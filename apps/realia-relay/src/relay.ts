import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { join } from "node:path";
import { WebSocketServer } from "ws";
import { newHostKey, newLessonCode, type ClientMessage, type LessonPack, type Role } from "@realia/shared";
import { createEventLog } from "./eventLog.js";
import { createPackStore, PackStoreError } from "./packs.js";
import { buildSeed, renderReport, type SeedData } from "./report.js";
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
} from "./rooms.js";

export const DEFAULT_PACK_ID = "a2-prepositions-place";

export interface RelayDirs {
  /** apps/realia-relay/packs — the built-in lessons. Never shipped in the extension. */
  bundledPacks: string;
  /** Approved generated packs (+ their audio and plan). */
  customPacks: string;
  reports: string;
  rooms: string;
}

export interface RelayOptions {
  port: number;
  dirs: RelayDirs;
  log?: (message: string) => void;
  /** How long the lost flag stays on. Tests shorten it. */
  lostMs?: number;
  /**
   * Browser origins allowed to open a WebSocket (the production relay allows only https://meet.google.com).
   * Unset means any, for tests and local work. A client that sends no Origin header is not a browser page and is not restricted.
   */
  allowedOrigins?: string[];
  /** Largest WebSocket message in bytes. Moves and drops are tiny, so the default is small. */
  maxPayload?: number;
  /** Most simultaneous sockets; more are refused with a "busy" close. */
  maxConnections?: number;
  /** If set, saving a lesson (POST /packs) needs this value in the x-upload-key header. For a relay that is on the internet. */
  uploadKey?: string;
  /** Where this relay is reached from outside, for the links it logs. Defaults to http://localhost:<port>. */
  publicUrl?: string;
}

export const DEFAULT_MAX_PAYLOAD = 64 * 1024;
export const DEFAULT_MAX_CONNECTIONS = 400;

function sameSecret(given: string | undefined, expected: string): boolean {
  if (typeof given !== "string") return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Who may call the relay's HTTP API from a browser: the extension's own
 * pages (the options page and popup) and nothing else. Not Meet: the
 * content script plays from the WebSocket alone and never fetches a pack,
 * because a pack holds every answer. Not any other website either, or any
 * page the teacher has open could read packs and plans off the relay.
 * (Audio files play through <audio>, which needs no CORS.)
 *
 * CORS keeps other pages' scripts out; it is not authentication. Anyone
 * who can reach the relay and knows a pack id can still open
 * /packs/<id> directly. Deployed beyond localhost, that route needs a
 * teacher credential.
 */
const ALLOWED_ORIGIN_RE = /^chrome-extension:\/\/[a-p]{32}$/;
const MAX_BODY_BYTES = 25 * 1024 * 1024; // a pack plus its mp3s, base64

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly problems: string[] = [],
  ) {
    super(message);
  }
}

function reportToken(): string {
  return randomBytes(12).toString("base64url").slice(0, 16);
}

/** Returns false (and has answered) if the request came from a browser origin that isn't allowed. */
function applyCors(req: IncomingMessage, res: ServerResponse): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // not a cross-origin browser request (curl, the report opened directly)
  if (!ALLOWED_ORIGIN_RE.test(origin)) {
    res.writeHead(403, { "content-type": "text/plain" }).end("origin not allowed");
    return false;
  }
  res.setHeader("access-control-allow-origin", origin);
  res.setHeader("vary", "Origin");
  return true;
}

function answerPreflight(req: IncomingMessage, res: ServerResponse) {
  res.writeHead(204, {
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type, x-upload-key",
    "access-control-max-age": "600",
    // Chrome's private-network check: Meet (public) calling the relay (localhost).
    ...(req.headers["access-control-request-private-network"] ? { "access-control-allow-private-network": "true" } : {}),
  });
  res.end();
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  // Requiring JSON forces a CORS preflight for any cross-origin caller,
  // so a page that isn't allowed can't even make the relay do work.
  if (!(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
    return Promise.reject(new HttpError(415, "Send JSON (content-type: application/json)"));
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new HttpError(413, "Request too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new HttpError(400, "Body is not valid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

export function createRelay(opts: RelayOptions) {
  const log = opts.log ?? ((m: string) => console.log(m));
  const packs = createPackStore({ bundled: opts.dirs.bundledPacks, custom: opts.dirs.customPacks });
  const events = createEventLog(opts.dirs.rooms);
  const reportTokens = new Map<string, string>();

  /** The pack a request names, or the shipped default if it can't be loaded — a room must always have a lesson. */
  function loadPackOrDefault(packId: string | undefined): LessonPack {
    if (packId) {
      try {
        return packs.load(packId);
      } catch (err) {
        log(`[relay] pack "${packId}" could not be loaded (${err instanceof Error ? err.message : String(err)}); using the default`);
      }
    }
    return packs.load(DEFAULT_PACK_ID);
  }

  function writeReport(code: string, html: string, seed: SeedData) {
    mkdirSync(opts.dirs.reports, { recursive: true });
    writeFileSync(join(opts.dirs.reports, `${code}.html`), html, "utf8");
    writeFileSync(join(opts.dirs.reports, `${code}.seed.json`), JSON.stringify(seed, null, 2), "utf8");
  }

  /** The report is built from the pack that was actually played, not the default. */
  function endSession(code: string, packId: string | undefined) {
    events.append(code, { t: Date.now(), type: "session", phase: "end" });
    const pack = loadPackOrDefault(packId);
    const lessonEvents = events.read(code);
    writeReport(code, renderReport({ code, events: lessonEvents, pack }), buildSeed({ code, events: lessonEvents, pack }));
    const token = reportToken();
    reportTokens.set(code, token);
    log(`[relay] report ready: ${(opts.publicUrl ?? `http://localhost:${opts.port}`).replace(/\/$/, "")}/r/${code}/${token}`);
  }

  /** Newest seed (last lesson's results), optionally for one pack — the "from last lesson" door's input. */
  function latestSeed(packId: string | null): SeedData | null {
    if (!existsSync(opts.dirs.reports)) return null;
    const seeds = readdirSync(opts.dirs.reports)
      .filter((f) => f.endsWith(".seed.json"))
      .map((f) => join(opts.dirs.reports, f))
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
    for (const path of seeds) {
      try {
        const seed = JSON.parse(readFileSync(path, "utf8")) as SeedData;
        if (!packId || seed.packId === packId) return seed;
      } catch {
        /* skip an unreadable seed */
      }
    }
    return null;
  }

  async function handleHttp(req: IncomingMessage, res: ServerResponse) {
    if (!applyCors(req, res)) return;
    if (req.method === "OPTIONS") return answerPreflight(req, res);

    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;

    if (req.method === "GET" && path === "/health") {
      res.writeHead(200, { "content-type": "text/plain" }).end("ok");
      return;
    }

    // Ids and titles only, for choosing a lesson. Never a lesson's link or contents.
    if (req.method === "GET" && path === "/packs") return sendJson(res, 200, { packs: packs.list() });

    // An approved pack, with the mp3s generated for its new words and its teaching plan.
    if (req.method === "POST" && path === "/packs") {
      if (opts.uploadKey && !sameSecret(req.headers["x-upload-key"] as string | undefined, opts.uploadKey)) {
        throw new HttpError(401, "Saving a lesson needs the upload key");
      }
      const body = (await readJsonBody(req)) as Record<string, unknown>;
      const isBare = body && typeof body === "object" && "items" in body; // the earlier client posted the pack itself
      const pack = packs.save(
        isBare
          ? { pack: body }
          : {
              pack: body.pack,
              audio: body.audio as Record<string, string> | undefined,
              plan: body.plan as string | undefined,
              token: body.token as string | undefined,
            },
      );
      // The link is generated when the pack is saved, and goes back to the teacher's options page only.
      return sendJson(res, 200, { ok: true, packId: pack.id, link: packs.linkFor(pack.id) });
    }

    // Card audio is not behind the lesson's token: the student's cards must play it, and a token in
    // an audio URL would hand her the link to the whole lesson. A recording of a word is not an answer.
    const audioMatch = path.match(/^\/packs\/([^/]+)\/audio\/([^/]+)$/);
    if (req.method === "GET" && audioMatch) {
      const file = packs.audioFile(audioMatch[1], audioMatch[2]);
      if (!file) throw new HttpError(404, "not found");
      res.writeHead(200, { "content-type": "audio/mpeg", "cache-control": "max-age=3600" });
      res.end(readFileSync(file));
      return;
    }

    // Everything else about a lesson — its file, its plan, how the student did — only at its link.
    // A wrong or missing token is a plain 404, indistinguishable from a lesson that doesn't exist.
    const linked = path.match(/^\/packs\/([^/]+)\/([^/]+)(?:\/(plan|seed))?$/);
    if (req.method === "GET" && linked) {
      const [, id, token, what] = linked;
      const pack = packs.loadWithToken(id, token);
      if (!what) return sendJson(res, 200, pack);
      if (what === "plan") {
        const plan = packs.plan(id);
        if (plan === null) throw new HttpError(404, "no plan saved for this pack");
        res.writeHead(200, { "content-type": "text/markdown; charset=utf-8" }).end(plan);
        return;
      }
      // Last lesson's results for this pack: the "from last lesson" door's input.
      const seed = latestSeed(id);
      if (!seed) throw new HttpError(404, "no lesson report yet");
      return sendJson(res, 200, seed);
    }

    // The report at /r/:code/:token — an unguessable URL, no login (docs/PRD.md, "8. The report").
    const reportMatch = path.match(/^\/r\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)$/);
    if (req.method === "GET" && reportMatch) {
      const [, code, token] = reportMatch;
      const htmlPath = join(opts.dirs.reports, `${code}.html`);
      if (reportTokens.get(code) !== token || !existsSync(htmlPath)) throw new HttpError(404, "not found");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(readFileSync(htmlPath, "utf8"));
      return;
    }

    throw new HttpError(404, "not found");
  }

  const server: Server = createServer((req, res) => {
    handleHttp(req, res).catch((err: unknown) => {
      if (res.headersSent) return;
      if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message, problems: err.problems });
      if (err instanceof PackStoreError) return sendJson(res, err.status, { error: err.message, problems: err.problems });
      log(`[relay] ${req.method} ${req.url} failed: ${err instanceof Error ? err.message : String(err)}`);
      sendJson(res, 500, { error: "Internal error" });
    });
  });

  const allowedOrigins = opts.allowedOrigins ? new Set(opts.allowedOrigins) : null;
  const wss = new WebSocketServer({
    server,
    maxPayload: opts.maxPayload ?? DEFAULT_MAX_PAYLOAD,
    // Only a browser sends an Origin. If there is one, it must be on the list (the production relay: Meet only).
    verifyClient: ({ origin }: { origin: string }) => !allowedOrigins || !origin || allowedOrigins.has(origin),
  });

  wss.on("connection", (ws) => {
    // A socket error (an oversized or malformed frame, a dropped connection) closes that socket; it must never reach the process.
    ws.on("error", () => {});
    if (wss.clients.size > (opts.maxConnections ?? DEFAULT_MAX_CONNECTIONS)) {
      ws.close(1013, "busy");
      return;
    }
    let session: { room: Room; role: Role; code: string } | null = null;

    ws.on("message", (raw) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }

      if (msg.type === "join") {
        if (session) return; // already joined
        // Roles from the room: `create` makes a new room with this connection as its host (the teacher), under a
        // code the relay picks; a matching hostKey gives the host the teacher's seat back. A plain join to a room
        // made the old way keeps this local development relay's old behaviour.
        let code = msg.code;
        let want: Role | undefined;
        if (msg.create) {
          do code = newLessonCode();
          while (findRoom(code));
          want = "teacher";
        } else {
          // A room its host created follows the room's rules: only the host key gets the teacher's seat.
          const existing = findRoom(code);
          if (existing?.hostKey) want = msg.hostKey && sameSecret(msg.hostKey, existing.hostKey) ? "teacher" : "student";
        }
        const joined = joinRoom(code, ws, want);
        if (!joined) {
          ws.close(4000, "room full");
          return;
        }
        session = { room: joined.room, role: joined.role, code };
        if (joined.wasCreated) {
          // The room starts on the pack its creator (the teacher) selected.
          events.append(code, { t: Date.now(), type: "session", phase: "start" });
          const pack = loadPackOrDefault(msg.packId);
          const prompt = seedInitialItem(joined.room, pack, 0);
          events.append(code, { t: Date.now(), type: "item", index: 0, prompt });
        }
        if (msg.create) joined.room.hostKey = newHostKey();

        ws.send(JSON.stringify({ type: "state", state: stateFor(joined.room, joined.role), yourRole: joined.role }));
        if (msg.create && joined.room.hostKey) ws.send(JSON.stringify({ type: "hosting", code, hostKey: joined.room.hostKey }));
        if (joined.role === "teacher") sendLesson(joined.room, packs.linkFor);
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
          if (event) events.append(session.code, event);
          break;
        }
        case "reveal":
          events.append(session.code, applyReveal(session.room, session.role, msg.cardId, msg.stage));
          break;
        case "setActivity": {
          let pack: LessonPack;
          try {
            pack = packs.load(msg.packId);
          } catch (err) {
            log(`[relay] setActivity refused: ${err instanceof Error ? err.message : String(err)}`);
            break;
          }
          if (msg.itemIndex < 0 || msg.itemIndex >= pack.items.length) break;
          const packChanged = session.room.pack?.id !== pack.id;
          const event = applySetActivity(session.room, session.role, pack, msg.itemIndex);
          if (event) events.append(session.code, event);
          if (event && packChanged) sendLesson(session.room, packs.linkFor);
          break;
        }
        case "mark": {
          const event = applyMark(session.role, msg.itemIndex, msg.verdict);
          if (event) events.append(session.code, event);
          break;
        }
        case "lost": {
          const code = session.code;
          const event = applyLost(session.room, session.role, opts.lostMs ?? LOST_MS, (off) => events.append(code, off));
          if (event) events.append(code, event);
          break;
        }
        default:
          break;
      }
    });

    ws.on("close", () => {
      if (!session) return;
      broadcast(session.room, session.role, { type: "peer", role: session.role, connected: false });
      const sessionEnded = leaveRoom(session.room, session.role);
      if (sessionEnded) endSession(session.code, session.room.state.activity?.packId);
    });
  });

  return {
    server,
    /** Resolves with the port actually bound (pass port 0 for any free port). */
    listen: () =>
      new Promise<number>((resolve) => {
        server.listen(opts.port, () => {
          const address = server.address();
          resolve(typeof address === "object" && address ? address.port : opts.port);
        });
      }),
    close: () =>
      new Promise<void>((resolve) => {
        for (const client of wss.clients) client.terminate();
        wss.close();
        server.close(() => resolve());
      }),
    /** For tests: the report token issued for a room, once its session has ended. */
    reportTokenFor: (code: string) => reportTokens.get(code),
    /** For tests: a lesson's link, as the teacher is given it. */
    linkFor: (packId: string) => packs.linkFor(packId),
  };
}
