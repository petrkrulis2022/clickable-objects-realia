import { newLessonCode } from "@realia/shared";
import { CODE_RE as SHARED_CODE_RE, newCode as newSharedCode } from "../../vennmeet-relay/src/rooms";
import { CREATE_HEADER } from "./room";
import type { Env } from "./env";
import { createPackStore, PackStoreError } from "./packStore";
import { PROPOSE_HEADER } from "./sharedRoom";
import { reportMarker, RETENTION_DAYS_DEFAULT, runRetention } from "./retention";
import { createTeacherKey, isTeacherKey, KEY_NAME_RE, listTeacherKeys, revokeTeacherKey } from "./teacherKeys";

export { RoomDO } from "./room";
export { SharedRoomDO } from "./sharedRoom";

// The relay's front door on Cloudflare. A socket is routed to its room's Durable Object; everything else is
// the same small HTTP API as the Node relay (apps/realia-relay/src/relay.ts), with lessons and reports in R2.
//
//   GET  /health                        ok
//   GET  /room/new        (WebSocket)    create a Realia lesson room (the creator is the teacher); the relay picks the code
//   GET  /room/<CODE>     (WebSocket)    join a Realia lesson room (as the student, or as the teacher with the host key) — from Meet only
//   GET  /shared/new      (WebSocket)    propose a VennMeet shared layer; the relay picks the code
//   GET  /shared/<CODE>   (WebSocket)    join (or rejoin) a VennMeet shared layer — from Meet, Zoom or Teams
//   GET  /packs                         ids and titles, for choosing a lesson
//   POST /packs                         save a lesson (needs the master upload key, or a teacher's own key)
//   GET|POST /admin/keys, DELETE /admin/keys/<name>   list, create, revoke teacher keys (master key only)
//   GET  /packs/<id>/audio/<file>       a generated word recording
//   GET  /packs/<id>/<token>[/plan|/seed]  a lesson, only at its link
//   GET  /r/<code>/<token>              a lesson report, only at its link

/** The extension's own pages may call the HTTP API; no website may. (CORS keeps pages out; it is not authentication.) */
const ALLOWED_ORIGIN_RE = /^chrome-extension:\/\/[a-p]{32}$/;
const MAX_BODY_BYTES = 25 * 1024 * 1024;
const ROOM_CODE_RE = /^[A-Za-z0-9_-]{3,32}$/;

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly problems: string[] = [],
  ) {
    super(message);
  }
}

function json(status: number, body: unknown, headers: Headers): Response {
  headers.set("content-type", "application/json");
  return new Response(JSON.stringify(body), { status, headers });
}

function sameSecret(given: string | null, expected: string): boolean {
  if (typeof given !== "string" || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

function originList(value: string): Set<string> {
  return new Set(value.split(",").map((o) => o.trim()).filter(Boolean));
}

function allowedSocketOrigins(env: Env): Set<string> {
  return originList(env.ALLOWED_ORIGINS ?? "https://meet.google.com");
}

/** The four call pages VennMeet's extension runs on (apps/vennmeet/public/manifest.json). */
const SHARED_DEFAULT_ORIGINS = "https://meet.google.com,https://app.zoom.us,https://teams.microsoft.com,https://teams.live.com";

/** A VennMeet shared layer: /shared/new creates one under a fresh code, /shared/<CODE> joins one. */
function openShared(request: Request, env: Env, which: string): Response | Promise<Response> {
  const origin = request.headers.get("origin");
  if (origin && !originList(env.SHARED_ALLOWED_ORIGINS ?? SHARED_DEFAULT_ORIGINS).has(origin)) {
    return new Response("origin not allowed", { status: 401 });
  }
  const headers = new Headers(request.headers);
  headers.delete(PROPOSE_HEADER); // only this Worker may say "this one may create a room"
  let code: string;
  if (which === "new") {
    code = newSharedCode();
    headers.set(PROPOSE_HEADER, "1");
  } else {
    code = decodeURIComponent(which);
    if (!SHARED_CODE_RE.test(code)) return new Response("a six-character code is needed: /shared/<CODE>", { status: 400 });
  }
  const forward = new Request(`https://shared.internal/shared/${code}`, { method: "GET", headers });
  return env.SHARED.get(env.SHARED.idFromName(code)).fetch(forward);
}

async function latestSeed(env: Env, packId: string): Promise<string | null> {
  const seeds: R2Object[] = [];
  let cursor: string | undefined;
  do {
    // include customMetadata so each seed says which lesson it belongs to (older type definitions lack the field)
    const page = await env.PACKS.list({ prefix: "reports/", cursor, include: ["customMetadata"] } as R2ListOptions);
    for (const o of page.objects) if (o.key.endsWith(".seed.json") && o.customMetadata?.packId === packId) seeds.push(o);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  seeds.sort((a, b) => b.uploaded.getTime() - a.uploaded.getTime());
  for (const s of seeds) {
    const body = await env.PACKS.get(s.key);
    if (body) return body.text();
  }
  return null;
}

async function handleHttp(request: Request, env: Env): Promise<Response> {
  const headers = new Headers();
  const origin = request.headers.get("origin");
  if (origin) {
    if (!ALLOWED_ORIGIN_RE.test(origin)) return new Response("origin not allowed", { status: 403 });
    headers.set("access-control-allow-origin", origin);
    headers.set("vary", "Origin");
  }
  if (request.method === "OPTIONS") {
    headers.set("access-control-allow-methods", "GET, POST, OPTIONS");
    headers.set("access-control-allow-headers", "content-type, x-upload-key");
    headers.set("access-control-max-age", "600");
    return new Response(null, { status: 204, headers });
  }

  const path = new URL(request.url).pathname;
  const packs = createPackStore(env.PACKS);

  if (request.method === "GET" && path === "/health") return new Response("ok", { headers });

  if (request.method === "GET" && path === "/packs") return json(200, { packs: await packs.list() }, headers);

  if (request.method === "POST" && path === "/packs") {
    // This Worker is always on the internet, so saving fails closed: no key configured means no saving.
    if (!env.UPLOAD_KEY) throw new HttpError(503, "Saving lessons is switched off until the relay has an upload key");
    const given = request.headers.get("x-upload-key");
    // The master key, or a teacher's own key that hasn't been revoked.
    if (!sameSecret(given, env.UPLOAD_KEY) && !(await isTeacherKey(env.PACKS, given))) {
      throw new HttpError(401, "Saving a lesson needs an upload key");
    }
    // JSON only: a page that isn't allowed can't send it without a preflight, which it would fail.
    if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
      throw new HttpError(415, "Send JSON (content-type: application/json)");
    }
    if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) throw new HttpError(413, "Request too large");
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) throw new HttpError(413, "Request too large");
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new HttpError(400, "Body is not valid JSON");
    }
    const isBare = body && typeof body === "object" && "items" in body; // the earlier client posted the pack itself
    const pack = await packs.save(
      isBare
        ? { pack: body }
        : { pack: body.pack, audio: body.audio as Record<string, string> | undefined, plan: body.plan as string | undefined, token: body.token as string | undefined },
    );
    return json(200, { ok: true, packId: pack.id, link: await packs.linkFor(pack.id) }, headers);
  }

  // Card audio is not behind the lesson's token: the student's cards must play it. A recording of a word is not an answer.
  const audioMatch = path.match(/^\/packs\/([^/]+)\/audio\/([^/]+)$/);
  if (request.method === "GET" && audioMatch) {
    const file = await packs.audioFile(audioMatch[1], audioMatch[2]);
    if (!file) throw new HttpError(404, "not found");
    headers.set("content-type", "audio/mpeg");
    headers.set("cache-control", "max-age=3600");
    return new Response(file.body, { headers });
  }

  // Everything else about a lesson only at its link. A wrong token is a plain 404, like a lesson that doesn't exist.
  const linked = path.match(/^\/packs\/([^/]+)\/([^/]+)(?:\/(plan|seed))?$/);
  if (request.method === "GET" && linked) {
    const [, id, token, what] = linked;
    const pack = await packs.loadWithToken(id, token);
    if (!what) return json(200, pack, headers);
    if (what === "plan") {
      const plan = await packs.plan(id);
      if (plan === null) throw new HttpError(404, "no plan saved for this pack");
      headers.set("content-type", "text/markdown; charset=utf-8");
      return new Response(plan, { headers });
    }
    const seed = await latestSeed(env, id);
    if (!seed) throw new HttpError(404, "no lesson report yet");
    headers.set("content-type", "application/json");
    return new Response(seed, { headers });
  }

  // Teacher keys (deploy/teacher-key.mjs): the master key only. A teacher's own key can save lessons, nothing here.
  if (path === "/admin/keys" || path.startsWith("/admin/keys/")) {
    if (!env.UPLOAD_KEY || !sameSecret(request.headers.get("x-upload-key"), env.UPLOAD_KEY)) throw new HttpError(401, "This needs the master upload key");
    if (request.method === "GET" && path === "/admin/keys") return json(200, { keys: await listTeacherKeys(env.PACKS) }, headers);
    if (request.method === "POST" && path === "/admin/keys") {
      let name: unknown;
      try {
        name = ((await request.json()) as { name?: unknown }).name;
      } catch {
        throw new HttpError(400, "Send JSON: { \"name\": \"...\" }");
      }
      if (typeof name !== "string" || !KEY_NAME_RE.test(name)) throw new HttpError(400, "A key's name is 1-48 letters, digits, dots, dashes or underscores");
      const key = await createTeacherKey(env.PACKS, name);
      if (!key) throw new HttpError(409, `"${name}" already has a key. Revoke it first to issue a new one.`);
      return json(201, { name, key }, headers);
    }
    const named = path.match(/^\/admin\/keys\/([^/]+)$/);
    if (request.method === "DELETE" && named) {
      const name = decodeURIComponent(named[1]);
      if (!KEY_NAME_RE.test(name)) throw new HttpError(400, "Not a key name");
      const revoked = await revokeTeacherKey(env.PACKS, name);
      if (!revoked) throw new HttpError(404, `No key is issued to "${name}"`);
      return json(200, { name, revoked }, headers);
    }
    throw new HttpError(404, "not found");
  }

  // The report at /r/:code/:token — an unguessable URL, no login.
  const reportMatch = path.match(/^\/r\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)$/);
  if (request.method === "GET" && reportMatch) {
    const [, code, token] = reportMatch;
    const expected = await env.PACKS.get(`reports/${code}.token`);
    if (!expected || !sameSecret(token, await expected.text())) throw new HttpError(404, "not found");
    const html = await env.PACKS.get(`reports/${code}.html`);
    if (!html) throw new HttpError(404, "not found");
    await env.PACKS.put(reportMarker(code), ""); // viewed: kept another 12 months
    headers.set("content-type", "text/html; charset=utf-8");
    return new Response(html.body, { headers });
  }

  throw new HttpError(404, "not found");
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if ((request.headers.get("upgrade") ?? "").toLowerCase() === "websocket") {
      const shared = url.pathname.match(/^\/shared\/([^/]+)$/);
      if (shared) return openShared(request, env, shared[1]);
      // Only a browser page sends an Origin; if there is one it must be on the list (Meet). Other clients are not pages.
      const origin = request.headers.get("origin");
      if (origin && !allowedSocketOrigins(env).has(origin)) return new Response("origin not allowed", { status: 401 });
      const m = url.pathname.match(/^\/room\/([^/]+)$/);
      const headers = new Headers(request.headers);
      headers.delete(CREATE_HEADER); // only this Worker may say "this one may create a room"
      let code: string;
      if (m?.[1] === "new") {
        code = newLessonCode();
        headers.set(CREATE_HEADER, "1");
      } else {
        code = m ? decodeURIComponent(m[1]) : "";
        if (!ROOM_CODE_RE.test(code)) return new Response("a room code is needed: /room/<CODE>", { status: 400 });
      }
      const forward = new Request(`https://room.internal/room/${encodeURIComponent(code)}`, { method: "GET", headers });
      return env.ROOM.get(env.ROOM.idFromName(code)).fetch(forward);
    }

    try {
      return await handleHttp(request, env);
    } catch (err) {
      const headers = new Headers();
      const origin = request.headers.get("origin");
      if (origin && ALLOWED_ORIGIN_RE.test(origin)) headers.set("access-control-allow-origin", origin);
      if (err instanceof HttpError) return json(err.status, { error: err.message, problems: err.problems }, headers);
      if (err instanceof PackStoreError) return json(err.status, { error: err.message, problems: err.problems }, headers);
      console.log(`[relay] ${request.method} ${url.pathname} failed: ${err instanceof Error ? err.message : String(err)}`);
      return json(500, { error: "Internal error" }, headers);
    }
  },
  /** Daily (wrangler.toml [triggers]): delete saved lessons and lesson reports nobody has touched for 12 months. */
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const days = Number(env.RETENTION_DAYS ?? RETENTION_DAYS_DEFAULT);
    ctx.waitUntil(
      runRetention(env.PACKS, new Date(), Number.isFinite(days) && days >= 0 ? days : RETENTION_DAYS_DEFAULT).then(({ deleted, lessons, reports }) => {
        console.log(`[retention] deleted ${deleted} object(s): ${lessons} lesson(s), ${reports} report(s) untouched for ${days} days`);
      }),
    );
  },
} satisfies ExportedHandler<Env>;

