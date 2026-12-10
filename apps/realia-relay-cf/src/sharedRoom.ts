import { DurableObject } from "cloudflare:workers";
import type { ClientMessage } from "@vennmeet/shared";
import {
  addConnection,
  applyMove,
  applyPin,
  applyPut,
  applyRemove,
  createRoom,
  leaveRoom,
  type Room,
} from "../../vennmeet-relay/src/rooms";
import type { Env } from "./env";

/** Cards are short text; anything this big is not a shared-layer message. */
export const SHARED_MAX_MESSAGE_CHARS = 64 * 1024;
/** A shared layer is between the people in one call. A generous cap, so a reconnect overlapping its old socket never hits it. */
export const SHARED_MAX_PEOPLE = 8;
const MAX_NAME_CHARS = 60;
/** Set by the Worker on /shared/new only, and stripped from anything a client sends: only that route may create a room. */
export const PROPOSE_HEADER = "x-venn-propose";

/**
 * One VennMeet shared layer. The Worker routes /shared/<CODE> here by idFromName(code), so everyone with the code
 * meets in this object. The room rules are the Node relay's, unchanged (apps/vennmeet-relay/src/rooms.ts), and so
 * are the promises in docs/SPEC-VENNMEET.md, "The relay holds nothing":
 *   - the room lives only in this object's memory, never in storage;
 *   - it exists only while someone is connected, and is dropped when the last person leaves;
 *   - nothing about the cards is logged.
 *
 * Sockets are accepted normally (not hibernated), so the room stays in memory while anyone is connected.
 */
export class SharedRoomDO extends DurableObject<Env> {
  private room: Room | null = null;

  async fetch(request: Request): Promise<Response> {
    const code = new URL(request.url).pathname.split("/")[2] ?? "";
    const mayPropose = request.headers.get(PROPOSE_HEADER) === "1";
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    server.accept();
    this.attach(server, code, mayPropose);
    return new Response(null, { status: 101, webSocket: client });
  }

  private attach(ws: WebSocket, code: string, mayPropose: boolean) {
    let joined: Room | null = null;

    const leave = () => {
      if (!joined) return;
      const room = joined;
      joined = null;
      if (leaveRoom(room, ws) && this.room === room) this.room = null; // the last one out: the room is gone
    };

    const handle = (raw: string) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (!msg || typeof msg !== "object") return;

      if (msg.type === "propose" || msg.type === "join") {
        if (joined) return; // already in the room
        const name = String(msg.name ?? "").slice(0, MAX_NAME_CHARS);
        if (msg.type === "propose") {
          if (!mayPropose) {
            ws.close(4003, "propose through /shared/new");
            return;
          }
          if (this.room) {
            // The new code is already in use (very unlikely). The client proposes again and gets another code.
            ws.close(4409, "code in use");
            return;
          }
          this.room = createRoom(code);
        } else {
          if (msg.code !== code || !this.room) {
            ws.close(4004, "room not found");
            return;
          }
          if (this.room.connections.size >= SHARED_MAX_PEOPLE) {
            ws.close(4000, "room full");
            return;
          }
        }
        joined = this.room;
        addConnection(joined, ws, name);
        return;
      }

      if (!joined) return; // must propose or join before anything else is accepted

      switch (msg.type) {
        case "put":
          if (msg.card && typeof msg.card === "object" && typeof msg.card.id === "string") applyPut(joined, msg.card);
          break;
        case "move":
          if (msg.pos && typeof msg.pos.x === "number" && typeof msg.pos.y === "number") applyMove(joined, ws, msg.id, msg.pos);
          break;
        case "pin":
          applyPin(joined, ws, msg.id);
          break;
        case "remove":
          applyRemove(joined, ws, msg.id);
          break;
        case "leave":
          leave();
          break;
        default:
          break;
      }
    };

    ws.addEventListener("message", (e) => {
      const raw = typeof e.data === "string" ? e.data : "";
      if (raw.length > SHARED_MAX_MESSAGE_CHARS) {
        ws.close(4009, "message too big");
        return;
      }
      try {
        handle(raw);
      } catch (err) {
        // The error only, never the message: it may carry card text.
        console.log(`[shared] message failed: ${err instanceof Error ? err.name : "error"}`);
      }
    });
    ws.addEventListener("close", leave);
    ws.addEventListener("error", leave);
  }
}
