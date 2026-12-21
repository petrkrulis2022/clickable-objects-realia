import { newLessonCode } from "@realia/shared";
import { CODE_RE as SHARED_CODE_RE, newCode as newSharedCode } from "../../vennmeet-relay/src/rooms";
import { CREATE_HEADER } from "./room";
import type { Env } from "./env";
import { createPackStore, PackStoreError } from "./packStore";
import { PROPOSE_HEADER } from "./sharedRoom";
import { reportMarker, RETENTION_DAYS_DEFAULT, runRetention } from "./retention";
import { createTeacherKey, isTeacherKey, keyAccess, KEY_NAME_RE, listTeacherKeys, revokeTeacherKey } from "./teacherKeys";
import { applyEvent, claimKey, dropOldClaims, portalUrl, reissueKey, subscriptionOfKey, verifySignature, type PaddleEvent } from "./billing";
import { EXTENSION_ORIGIN_RE, json, originList, sameSecret, siteOrigins } from "./http";
import { handleStudio } from "./studio";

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
//   POST /billing/paddle                Paddle's signed notifications (subscriptions, payments)
//   POST /billing/claim                 the thank-you page: the new key for a finished checkout, once (vennmeet.dev only)
//   GET  /billing/status                what the key in x-upload-key gives (plan, until when)
//   POST /billing/portal                a link to Paddle's customer portal for the key's subscription
//   POST /admin/billing/reissue         a new key for a subscription (master key only)
//
// The teacher studio and homework links (src/studio.ts; from vennmeet.dev, SITE_ORIGINS, or the extension).
// /studio/* needs a teacher's key as "Authorization: Bearer <key>" (a pilot key, a paid key in its time, or the master key).
//   GET    /studio/me                   the key's plan, and this month's VennMeet AI allowance
//   GET    /studio/exercises            the key's own exercise sets: id, title, created, link
//   POST   /studio/exercises            save an exercise set {set}: checked, given an id; answers {id, link}
//   DELETE /studio/exercises/<id>       delete one of the key's own sets (and its slides)
//   PUT    /studio/exercises/<id>/slides replace a set's slides: PNG, JPEG or WebP images (src/exerciseSlides.ts)
//   GET    /studio/lessons              the key's own lessons (for the extension's notes picker): id, title, created
//   POST   /studio/lessons              save a lesson {lesson: {title, deck, exerciseSetId?}}: the deck checked; answers {id}
//   GET    /studio/lessons/<id>         one of the key's own lessons, with its deck
//   DELETE /studio/lessons/<id>         delete one of the key's own lessons
//   POST   /studio/ai                   VennMeet AI (Claude), streamed back as server-sent events; nothing is kept
//   GET    /ex/<id>                     an exercise set, for the player at vennmeet.dev/x/<id> (public, no key)
//   GET    /ex/<id>/slides[/<file>]     its slides: the list, then each image (public, for the player's Slides button)
//
// With BILLING_ENFORCED=1, /room/new and /shared/new need a working key as ?k=<key>; joining a room never does.

/** The extension's own pages may call the HTTP API; no website may. (CORS keeps pages out; it is not authentication.) */
const ALLOWED_ORIGIN_RE = EXTENSION_ORIGIN_RE;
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

function allowedSocketOrigins(env: Env): Set<string> {
  return originList(env.ALLOWED_ORIGINS ?? "https://meet.google.com");
}

/** The four call pages VennMeet's extension runs on (apps/vennmeet/public/manifest.json). */
const SHARED_DEFAULT_ORIGINS = "https://meet.google.com,https://app.zoom.us,https://teams.microsoft.com,https://teams.live.com";

/** Close code for "creating a room needs a plan": the extension shows where to start a trial or renew. */
const PLAN_NEEDED = 4402;

/** A socket the extension can read a reason from: accepted, then closed straight away with the code. */
function refuseSocket(code: number, reason: string): Response {
  const pair = new WebSocketPair();
  const [client, server] = Object.values(pair);
  server.accept();
  server.close(code, reason);
  return new Response(null, { status: 101, webSocket: client });
}

/** With paid plans switched on, may this request create a room? The master key, a pilot key, or a paid key in its time. */
async function mayCreate(request: Request, env: Env): Promise<boolean> {
  if (env.BILLING_ENFORCED !== "1") return true;
  const key = new URL(request.url).searchParams.get("k");
  if (env.UPLOAD_KEY && sameSecret(key, env.UPLOAD_KEY)) return true;
  return (await keyAccess(env.PACKS, key))?.ok === true;
}

/** A VennMeet shared layer: /shared/new creates one under a fresh code, /shared/<CODE> joins one. */
async function openShared(request: Request, env: Env, which: string): Promise<Response> {
  const origin = request.headers.get("origin");
  if (origin && !originList(env.SHARED_ALLOWED_ORIGINS ?? SHARED_DEFAULT_ORIGINS).has(origin)) {
    return new Response("origin not allowed", { status: 401 });
  }
  const headers = new Headers(request.headers);
  headers.delete(PROPOSE_HEADER); // only this Worker may say "this one may create a room"
  let code: string;
  if (which === "new") {
    if (!(await mayCreate(request, env))) return refuseSocket(PLAN_NEEDED, "plan needed");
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
  const path0 = new URL(request.url).pathname;
  // The website's thank-you page may ask for the new key; no other page may call the relay.
  const siteMayCall = path0 === "/billing/claim" && !!origin && siteOrigins(env).has(origin);
  if (origin) {
    if (!ALLOWED_ORIGIN_RE.test(origin) && !siteMayCall) return new Response("origin not allowed", { status: 403 });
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

  // Paddle's notifications: signed with the destination's secret; the raw body is what was signed.
  if (request.method === "POST" && path === "/billing/paddle") {
    if (!env.PADDLE_WEBHOOK_SECRET) throw new HttpError(503, "Paid plans are not set up on this relay");
    const raw = await request.text();
    if (raw.length > 1024 * 1024) throw new HttpError(413, "Request too large");
    if (!(await verifySignature(request.headers.get("paddle-signature"), raw, env.PADDLE_WEBHOOK_SECRET, Math.floor(Date.now() / 1000)))) {
      throw new HttpError(401, "Bad signature");
    }
    let event: PaddleEvent;
    try {
      event = JSON.parse(raw) as PaddleEvent;
    } catch {
      throw new HttpError(400, "Body is not valid JSON");
    }
    const outcome = await applyEvent(env.PACKS, event);
    // The event type and outcome only: never ids, which link a person to a payment.
    console.log(`[billing] ${event.event_type}: ${outcome}`);
    return json(200, { ok: true }, headers);
  }

  if (request.method === "POST" && path === "/billing/claim") {
    let txn: unknown;
    try {
      txn = ((await request.json()) as { transaction_id?: unknown }).transaction_id;
    } catch {
      throw new HttpError(400, "Send JSON: { \"transaction_id\": \"txn_...\" }");
    }
    if (typeof txn !== "string") throw new HttpError(400, "transaction_id is needed");
    const result = await claimKey(env.PACKS, txn);
    headers.set("cache-control", "no-store");
    if ("key" in result) return json(200, result, headers);
    return json("pending" in result ? 202 : 410, result, headers);
  }

  if (request.method === "GET" && path === "/billing/status") {
    const access = await keyAccess(env.PACKS, request.headers.get("x-upload-key"));
    if (!access) throw new HttpError(404, "Not a VennMeet key");
    return json(200, access, headers);
  }

  if (request.method === "POST" && path === "/billing/portal") {
    const key = request.headers.get("x-upload-key") ?? "";
    const owner = key ? await subscriptionOfKey(env.PACKS, key) : null;
    if (!owner?.customerId) throw new HttpError(404, "This key has no paid plan to manage");
    const url = await portalUrl(env, owner.customerId, owner.subId);
    if (!url) throw new HttpError(502, "Paddle didn't answer. Try again in a moment.");
    return json(200, { url }, headers);
  }

  if (request.method === "POST" && path === "/admin/billing/reissue") {
    if (!env.UPLOAD_KEY || !sameSecret(request.headers.get("x-upload-key"), env.UPLOAD_KEY)) throw new HttpError(401, "This needs the master upload key");
    let sub: unknown;
    try {
      sub = ((await request.json()) as { subscription_id?: unknown }).subscription_id;
    } catch {
      throw new HttpError(400, "Send JSON: { \"subscription_id\": \"sub_...\" }");
    }
    if (typeof sub !== "string" || !/^sub_[a-z0-9]{10,64}$/.test(sub)) throw new HttpError(400, "subscription_id is needed");
    const key = await reissueKey(env.PACKS, sub);
    if (!key) throw new HttpError(404, "No such subscription on this relay");
    return json(201, { subscription_id: sub, key }, headers);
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
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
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
        if (!(await mayCreate(request, env))) return refuseSocket(PLAN_NEEDED, "plan needed");
        code = newLessonCode();
        headers.set(CREATE_HEADER, "1");
      } else {
        code = m ? decodeURIComponent(m[1]) : "";
        if (!ROOM_CODE_RE.test(code)) return new Response("a room code is needed: /room/<CODE>", { status: 400 });
      }
      const forward = new Request(`https://room.internal/room/${encodeURIComponent(code)}`, { method: "GET", headers });
      return env.ROOM.get(env.ROOM.idFromName(code)).fetch(forward);
    }

    // The studio and homework links answer the website too, with their own CORS rules and errors.
    const studio = await handleStudio(request, env, ctx);
    if (studio) return studio;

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
    ctx.waitUntil(dropOldClaims(env.PACKS).then((n) => { if (n) console.log(`[billing] dropped ${n} unclaimed key(s) older than 30 days`); }));
  },
} satisfies ExportedHandler<Env>;

