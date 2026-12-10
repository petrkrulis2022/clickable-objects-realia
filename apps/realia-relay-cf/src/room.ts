import { DurableObject } from "cloudflare:workers";
import { newHostKey, type ClientMessage, type LessonEvent, type LessonPack, type Role } from "@realia/shared";
import {
  applyDrop,
  applyLost,
  applyMark,
  applyMove,
  applyReveal,
  applySetActivity,
  broadcast,
  findRoom,
  joinRoom,
  LOST_MS,
  leaveRoom,
  seedInitialItem,
  sendLesson,
  stateFor,
  type Room,
} from "../../realia-relay/src/rooms";
import { buildSeed, renderReport } from "../../realia-relay/src/report";
import type { Env } from "./env";
import { createPackStore, type PackStore } from "./packStore";

export const DEFAULT_PACK_ID = "a2-prepositions-place";
/** Moves and drops are tiny; anything this big is not a lesson message. */
export const MAX_MESSAGE_CHARS = 64 * 1024;
/** Set by the Worker on /room/new only, and stripped from anything a client sends: only that route may create a room. */
export const CREATE_HEADER = "x-room-create";

function sameKey(given: string, expected: string): boolean {
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

/**
 * One lesson room. Every socket for a room code reaches the same object (the Worker routes by
 * idFromName(code)), so the teacher and the student always meet here. The same room logic as the Node
 * relay (apps/realia-relay/src/rooms.ts) runs unchanged; this class only does what relay.ts does around it:
 * joining, routing messages, logging events, and writing the report when the lesson ends.
 *
 * Sockets are accepted normally (not hibernated), so the room stays in memory for as long as anyone is
 * connected — its state is the live stage and its timers.
 */
export class RoomDO extends DurableObject<Env> {
  private packs: PackStore;
  private events: LessonEvent[] = [];

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.packs = createPackStore(env.PACKS);
  }

  async fetch(request: Request): Promise<Response> {
    const code = decodeURIComponent(new URL(request.url).pathname.split("/")[2] ?? "");
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    server.accept();
    this.attach(server, code, request.headers.get(CREATE_HEADER) === "1");
    return new Response(null, { status: 101, webSocket: client });
  }

  private log(message: string) {
    console.log(message);
  }

  private append(event: LessonEvent) {
    this.events.push(event);
  }

  /** The pack a request names, or the shipped default if it can't be loaded — a room must always have a lesson. */
  private async loadPackOrDefault(packId: string | undefined): Promise<LessonPack> {
    if (packId) {
      try {
        return await this.packs.load(packId);
      } catch (err) {
        this.log(`[relay] pack "${packId}" could not be loaded (${err instanceof Error ? err.message : String(err)}); using the default`);
      }
    }
    return this.packs.load(DEFAULT_PACK_ID);
  }

  private async lessonTo(room: Room) {
    if (!room.pack) return;
    const link = await this.packs.linkFor(room.pack.id);
    sendLesson(room, () => link);
  }

  /** The report is built from the pack that was actually played, kept in R2, and its link logged. */
  private async endSession(code: string, packId: string | undefined) {
    this.append({ t: Date.now(), type: "session", phase: "end" });
    const pack = await this.loadPackOrDefault(packId);
    const events = this.events;
    this.events = [];
    const token = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
    await this.env.PACKS.put(`reports/${code}.html`, renderReport({ code, events, pack }), { httpMetadata: { contentType: "text/html; charset=utf-8" } });
    await this.env.PACKS.put(`reports/${code}.seed.json`, JSON.stringify(buildSeed({ code, events, pack })), { customMetadata: { packId: pack.id } });
    await this.env.PACKS.put(`reports/${code}.token`, token);
    const base = (this.env.PUBLIC_URL ?? "").replace(/\/$/, "");
    this.log(`[relay] report ready: ${base}/r/${code}/${token}`);
  }

  private attach(ws: WebSocket, code: string, mayCreate: boolean) {
    let session: { room: Room; role: Role; code: string } | null = null;
    // One socket's messages are handled strictly in order, even though loading a lesson waits on R2.
    let queue: Promise<void> = Promise.resolve();

    const handle = async (raw: string) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }

      if (msg.type === "join") {
        if (session) return; // already joined
        // Roles come from the room, never from the person. The creator (through /room/new) is the teacher;
        // everyone who joins with the code is the student; only the creator's host key gives the teacher's
        // seat back. A join never makes a room.
        const existing = findRoom(code);
        let want: Role;
        if (msg.create) {
          if (!mayCreate) {
            ws.close(4003, "create through /room/new");
            return;
          }
          if (existing) {
            ws.close(4409, "code in use"); // very unlikely; the client creates again and gets another code
            return;
          }
          want = "teacher";
        } else {
          if (msg.code !== code || !existing) {
            ws.close(4004, "room not found");
            return;
          }
          want = msg.hostKey && existing.hostKey && sameKey(msg.hostKey, existing.hostKey) ? "teacher" : "student";
        }
        const joined = joinRoom(code, ws, want);
        if (!joined) {
          ws.close(4000, "room full");
          return;
        }
        session = { room: joined.room, role: joined.role, code };
        if (joined.wasCreated) {
          // The room starts on the pack its creator (the teacher) selected.
          this.events = [];
          this.append({ t: Date.now(), type: "session", phase: "start" });
          const pack = await this.loadPackOrDefault(msg.packId);
          await this.packs.touch(pack.id); // played: kept another 12 months
          const prompt = seedInitialItem(joined.room, pack, 0);
          this.append({ t: Date.now(), type: "item", index: 0, prompt });
        }
        if (msg.create) joined.room.hostKey = newHostKey();
        ws.send(JSON.stringify({ type: "state", state: stateFor(joined.room, joined.role), yourRole: joined.role }));
        if (msg.create && joined.room.hostKey) ws.send(JSON.stringify({ type: "hosting", code, hostKey: joined.room.hostKey }));
        if (joined.role === "teacher") await this.lessonTo(joined.room);
        broadcast(joined.room, joined.role, { type: "peer", role: joined.role, connected: true });
        return;
      }

      if (!session) return; // must join before anything else is accepted

      switch (msg.type) {
        case "move":
          applyMove(session.room, session.role, msg.id, msg.pos);
          break;
        case "drop": {
          const event = applyDrop(session.room, session.role, msg.id, msg.zoneId, ws);
          if (event) this.append(event);
          break;
        }
        case "reveal":
          this.append(applyReveal(session.room, session.role, msg.cardId, msg.stage));
          break;
        case "setActivity": {
          let pack: LessonPack;
          try {
            pack = await this.packs.load(msg.packId);
          } catch (err) {
            this.log(`[relay] setActivity refused: ${err instanceof Error ? err.message : String(err)}`);
            break;
          }
          if (msg.itemIndex < 0 || msg.itemIndex >= pack.items.length) break;
          const packChanged = session.room.pack?.id !== pack.id;
          const event = applySetActivity(session.room, session.role, pack, msg.itemIndex);
          if (event) this.append(event);
          if (event && packChanged) await this.lessonTo(session.room);
          break;
        }
        case "mark": {
          const event = applyMark(session.role, msg.itemIndex, msg.verdict);
          if (event) this.append(event);
          break;
        }
        case "lost": {
          const event = applyLost(session.room, session.role, LOST_MS, (off) => this.append(off));
          if (event) this.append(event);
          break;
        }
        default:
          break;
      }
    };

    ws.addEventListener("message", (e) => {
      const raw = typeof e.data === "string" ? e.data : "";
      if (raw.length > MAX_MESSAGE_CHARS) {
        ws.close(4009, "message too big"); // 3000-4999: the range a server may send from close()
        return;
      }
      queue = queue.then(() => handle(raw)).catch((err) => this.log(`[relay] message failed: ${err instanceof Error ? err.message : String(err)}`));
    });

    let closed = false;
    const onClose = () => {
      if (closed) return;
      closed = true;
      queue = queue.then(async () => {
        if (!session) return;
        broadcast(session.room, session.role, { type: "peer", role: session.role, connected: false });
        const ended = leaveRoom(session.room, session.role);
        if (ended) await this.endSession(session.code, session.room.state.activity?.packId);
      }).catch((err) => this.log(`[relay] close failed: ${err instanceof Error ? err.message : String(err)}`));
    };
    ws.addEventListener("close", onClose);
    ws.addEventListener("error", onClose);
  }
}
