// The teacher studio's API and the homework links, for vennmeet.dev (SITE_ORIGINS) and the extension.
//
//   GET    /studio/me                   { plan, until?, status?, ok, ai: { available, usedUsd, capUsd, resetsOn } }
//   GET    /studio/exercises            { sets: [{ id, title, created, link }] }   the key's own, newest first
//   POST   /studio/exercises            { set } -> 201 { id, link }   (422 { error, problems } if the set doesn't pass)
//   DELETE /studio/exercises/<id>       { id, deleted: true }   only the key that saved it (its slides go too)
//   PUT    /studio/exercises/<id>/slides { slides: [{ title?, image: "data:image/webp;base64,..." }] } -> { id, slides }
//                                       replaces the set's slides (an empty list takes them away); only the key that
//                                       saved the set; PNG, JPEG or WebP only (src/exerciseSlides.ts)
//   GET    /studio/lessons              { lessons: [{ id, title, created, exerciseSetId? }] }   the key's own, newest first
//   POST   /studio/lessons              { lesson: { title, deck, exerciseSetId? } } -> 201 { id, title, created }
//                                       (422 { error, problems } if the deck doesn't pass @vennmeet/shared's checkDeck)
//   GET    /studio/lessons/<id>         { id, title, created, deck, exerciseSetId? }   only the key that saved it
//   DELETE /studio/lessons/<id>         { id, deleted: true }   only the key that saved it
//   POST   /studio/ai                   { system?, messages, maxTokens?, effort? } -> server-sent events (src/studioAi.ts)
//   GET    /ex/<id>                     the set's JSON, for the player; public, no owner data
//   GET    /ex/<id>/slides              { slides: [{ title, src }] } for the player's Slides button (an empty list if none)
//   GET    /ex/<id>/slides/<file>       one slide image; public, cached for a year (the name is its hash)
//
// /studio/* needs "Authorization: Bearer <key>": a pilot key, a paid key in its time (trialing, active, the grace
// days), or the master UPLOAD_KEY. /studio/me also answers a paid key whose time is over, so the studio can say so.
// Writes: exercise sets (ex/<id>.json) and their slides (exslides/<id>...), lessons for the extension (studio/lessons/<id>.json: a title, a checked deck
// and a set id) and VennMeet AI usage counters (usage/...). Nothing else, and no prompt, file or reply is ever
// written or logged.
import { SET_ID_RE, validateExerciseSet } from "@vennmeet/exercises";
import { checkDeck, DECK_LIMITS, DeckImportError, type Deck } from "@vennmeet/shared";
import type { Env } from "./env";
import { deleteSet, listSets, loadSetJson, MAX_SETS_PER_KEY, ownerOf, saveSet } from "./exerciseSets";
import { checkSlides, loadSlide, MAX_SLIDES_BODY_BYTES, publicList, readManifest, saveSlides } from "./exerciseSlides";
import { EXTENSION_ORIGIN_RE, json, sameSecret, siteOrigins } from "./http";
import { AiStartError, allowanceUsedUp, capUsd, addUsage, MAX_AI_BODY_BYTES, nextMonthStart, parseAiRequest, readUsage, startAi, streamReply } from "./studioAi";
import { deleteLesson, listLessons, loadLesson, MAX_LESSON_TITLE, MAX_LESSONS_PER_KEY, saveLesson } from "./studioLessons";
import { fingerprint, keyAccess } from "./teacherKeys";

/** An exercise set as JSON: a few KB; 256 KB is far more than the validator's limits allow. */
const MAX_SET_BODY_BYTES = 256 * 1024;

/** A path segment, decoded; "" if it isn't valid percent-encoding (then no set has that id). */
function segment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return "";
  }
}

export interface StudioDeps {
  /** For tests: where the Anthropic SDK sends its requests. */
  anthropicFetch?: typeof fetch;
  now?: () => Date;
}

class StudioError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

interface Caller {
  fingerprint: string;
  plan: "master" | "pilot" | "paid";
  until?: string;
  status?: string;
  ok: boolean;
}

/** Who is asking, from the Bearer key. A plan that has ended is refused unless `allowEnded`. */
async function caller(request: Request, env: Env, now: Date, allowEnded = false): Promise<Caller> {
  const m = /^Bearer\s+(\S{1,200})\s*$/i.exec(request.headers.get("authorization") ?? "");
  const key = m?.[1] ?? null;
  if (!key) throw new StudioError(401, "Your VennMeet key is missing. Add it in Settings.");
  if (env.UPLOAD_KEY && sameSecret(key, env.UPLOAD_KEY)) return { fingerprint: await fingerprint(key), plan: "master", ok: true };
  const access = await keyAccess(env.PACKS, key, now);
  if (!access) throw new StudioError(401, "This VennMeet key isn't recognised. Check it in Settings.");
  if (!access.ok && !allowEnded) throw new StudioError(403, "Your VennMeet plan has ended. Renew it to use the studio again.", { plan: access.plan, until: access.until });
  return { fingerprint: await fingerprint(key), ...access };
}

/** The body, at most `max` bytes (the read stops there), as parsed JSON. JSON only, so pages must ask first (CORS). */
async function readJson(request: Request, max: number, example: string): Promise<unknown> {
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    throw new StudioError(415, "Send JSON (content-type: application/json)");
  }
  if (Number(request.headers.get("content-length") ?? 0) > max) throw new StudioError(413, "Request too large");
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (request.body) {
    const reader = request.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        await reader.cancel().catch(() => {});
        throw new StudioError(413, "Request too large");
      }
      chunks.push(value);
    }
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    // Never pass the parser's message on or log it: it quotes the body.
    throw new StudioError(400, `Send JSON: ${example}`);
  }
}

async function exercisesRoute(request: Request, env: Env, path: string, now: Date, headers: Headers): Promise<Response> {
  const who = await caller(request, env, now);
  if (path === "/studio/exercises" && request.method === "GET") {
    headers.set("cache-control", "no-store");
    return json(200, { sets: await listSets(env.PACKS, who.fingerprint) }, headers);
  }
  if (path === "/studio/exercises" && request.method === "POST") {
    const body = (await readJson(request, MAX_SET_BODY_BYTES, '{ "set": { ... } }')) as { set?: unknown } | null;
    if (!body || typeof body !== "object" || !("set" in body)) throw new StudioError(400, 'Send JSON: { "set": { ... } }');
    const checked = validateExerciseSet(body.set);
    if (!checked.ok) throw new StudioError(422, "This exercise set has problems.", { problems: checked.problems });
    if ((await listSets(env.PACKS, who.fingerprint)).length >= MAX_SETS_PER_KEY) {
      throw new StudioError(409, `You have ${MAX_SETS_PER_KEY} exercise sets. Delete some to make room.`);
    }
    const { id, link } = await saveSet(env.PACKS, checked.set, who.fingerprint, now);
    return json(201, { id, link }, headers);
  }
  const one = path.match(/^\/studio\/exercises\/([^/]+)$/);
  if (one && request.method === "DELETE") {
    const id = segment(one[1]);
    const outcome = await deleteSet(env.PACKS, id, who.fingerprint);
    if (outcome === "missing") throw new StudioError(404, "There is no exercise set with this id.");
    if (outcome === "not-yours") throw new StudioError(403, "This exercise set was saved with another key.");
    return json(200, { id, deleted: true }, headers);
  }
  const slides = path.match(/^\/studio\/exercises\/([^/]+)\/slides$/);
  if (slides && request.method === "PUT") {
    const id = segment(slides[1]);
    const owner = await ownerOf(env.PACKS, id);
    if (owner === null) throw new StudioError(404, "There is no exercise set with this id.");
    if (owner !== who.fingerprint) throw new StudioError(403, "This exercise set was saved with another key.");
    const checked = checkSlides(await readJson(request, MAX_SLIDES_BODY_BYTES, '{ "slides": [{ "title": "...", "image": "data:image/webp;base64,..." }] }'));
    if (!checked.ok) throw new StudioError(422, "These slides have problems.", { problems: checked.problems });
    const stored = await saveSlides(env.PACKS, id, checked.slides);
    headers.set("cache-control", "no-store");
    return json(200, { id, ...publicList(id, stored) }, headers);
  }
  throw new StudioError(404, "not found");
}

/** A lesson's body, checked: a title, a deck that passes the extension's import rules (with size limits), a set id. */
function checkLesson(raw: unknown): { title: string; deck: Deck; exerciseSetId?: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new StudioError(400, 'Send JSON: { "lesson": { "title": "...", "deck": { ... } } }');
  const lesson = raw as Record<string, unknown>;
  const problems: string[] = [];
  for (const k of Object.keys(lesson)) if (!["title", "deck", "exerciseSetId"].includes(k)) problems.push(`lesson: unknown field "${k}"`);
  const title = typeof lesson.title === "string" ? lesson.title.trim() : "";
  if (!title || title.length > MAX_LESSON_TITLE || /[\u0000-\u001f\u007f]/.test(title)) problems.push(`lesson.title: one line of text, 1 to ${MAX_LESSON_TITLE} characters`);
  if (lesson.exerciseSetId !== undefined && (typeof lesson.exerciseSetId !== "string" || !SET_ID_RE.test(lesson.exerciseSetId))) {
    problems.push("lesson.exerciseSetId: must be the id of an exercise set (12 characters)");
  }
  let deck: Deck | undefined;
  try {
    deck = checkDeck(lesson.deck, { limits: DECK_LIMITS });
    if (deck.visibility !== "private") problems.push('lesson.deck: a lesson\'s deck must be "private" (the teacher\'s own notes)');
  } catch (err) {
    if (!(err instanceof DeckImportError)) throw err;
    problems.push(`lesson.deck: ${err.message}`);
  }
  if (problems.length || !deck) throw new StudioError(422, "This lesson has problems.", { problems });
  return { title, deck, ...(lesson.exerciseSetId ? { exerciseSetId: lesson.exerciseSetId as string } : {}) };
}

async function lessonsRoute(request: Request, env: Env, path: string, now: Date, headers: Headers): Promise<Response> {
  const who = await caller(request, env, now);
  headers.set("cache-control", "no-store");
  if (path === "/studio/lessons" && request.method === "GET") {
    return json(200, { lessons: await listLessons(env.PACKS, who.fingerprint) }, headers);
  }
  if (path === "/studio/lessons" && request.method === "POST") {
    const body = (await readJson(request, MAX_SET_BODY_BYTES, '{ "lesson": { "title": "...", "deck": { ... } } }')) as { lesson?: unknown } | null;
    if (!body || typeof body !== "object" || !("lesson" in body)) throw new StudioError(400, 'Send JSON: { "lesson": { "title": "...", "deck": { ... } } }');
    const lesson = checkLesson(body.lesson);
    if ((await listLessons(env.PACKS, who.fingerprint)).length >= MAX_LESSONS_PER_KEY) {
      throw new StudioError(409, `You have ${MAX_LESSONS_PER_KEY} lessons. Delete some to make room.`);
    }
    const info = await saveLesson(env.PACKS, lesson, who.fingerprint, now);
    return json(201, { id: info.id, title: info.title, created: info.created }, headers);
  }
  const one = path.match(/^\/studio\/lessons\/([^/]+)$/);
  if (one && (request.method === "GET" || request.method === "DELETE")) {
    const id = segment(one[1]);
    const outcome = request.method === "GET" ? await loadLesson(env.PACKS, id, who.fingerprint) : await deleteLesson(env.PACKS, id, who.fingerprint);
    if (outcome === "missing") throw new StudioError(404, "There is no lesson with this id.");
    if (outcome === "not-yours") throw new StudioError(403, "This lesson was saved with another key.");
    return json(200, outcome === "deleted" ? { id, deleted: true } : outcome, headers);
  }
  throw new StudioError(404, "not found");
}

async function aiRoute(request: Request, env: Env, ctx: ExecutionContext, now: Date, headers: Headers, deps: StudioDeps): Promise<Response> {
  const who = await caller(request, env, now);
  if (!env.ANTHROPIC_API_KEY) throw new StudioError(503, "VennMeet AI isn't switched on yet. Connect your own AI in Settings.");
  const parsed = parseAiRequest(await readJson(request, MAX_AI_BODY_BYTES, '{ "messages": [{ "role": "user", "text": "..." }] }'));
  if (!parsed.ok) throw new StudioError(400, "This request isn't in the right form.", { problems: parsed.problems });

  const cap = capUsd(env);
  const used = await readUsage(env.PACKS, who.fingerprint, now);
  if (used.usd >= cap) {
    throw new StudioError(402, allowanceUsedUp(now), { usedUsd: used.usd, capUsd: cap, resetsOn: nextMonthStart(now).toISOString().slice(0, 10) });
  }

  let started;
  try {
    started = await startAi(parsed.req, { apiKey: env.ANTHROPIC_API_KEY, fetch: deps.anthropicFetch });
  } catch (err) {
    if (err instanceof AiStartError) throw new StudioError(err.status, err.message);
    throw err;
  }
  const { body, done } = streamReply(started, (call) => addUsage(env.PACKS, who.fingerprint, now, call), cap);
  ctx.waitUntil(done);
  headers.set("content-type", "text/event-stream; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(body, { status: 200, headers });
}

async function meRoute(request: Request, env: Env, now: Date, headers: Headers): Promise<Response> {
  const who = await caller(request, env, now, true);
  const used = await readUsage(env.PACKS, who.fingerprint, now);
  headers.set("cache-control", "no-store");
  return json(
    200,
    {
      plan: who.plan,
      ...(who.until ? { until: who.until } : {}),
      ...(who.status ? { status: who.status } : {}),
      ok: who.ok,
      ai: { available: !!env.ANTHROPIC_API_KEY, usedUsd: used.usd, capUsd: capUsd(env), resetsOn: nextMonthStart(now).toISOString().slice(0, 10) },
    },
    headers,
  );
}

async function publicSet(request: Request, env: Env, path: string, headers: Headers): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") throw new StudioError(404, "not found");
  const list = path.match(/^\/ex\/([^/]+)\/slides$/);
  if (list) {
    const id = segment(list[1]);
    if ((await ownerOf(env.PACKS, id)) === null) throw new StudioError(404, "There is no exercise set at this address.");
    headers.set("cache-control", "public, max-age=60");
    return json(200, publicList(id, await readManifest(env.PACKS, id)), headers);
  }
  const one = path.match(/^\/ex\/([^/]+)\/slides\/([^/]+)$/);
  if (one) {
    const slide = await loadSlide(env.PACKS, segment(one[1]), segment(one[2]));
    if (!slide) throw new StudioError(404, "There is no slide at this address.");
    headers.set("content-type", slide.type);
    headers.set("cache-control", "public, max-age=31536000, immutable");
    headers.set("x-content-type-options", "nosniff");
    headers.set("content-security-policy", "default-src 'none'; sandbox");
    return new Response(request.method === "HEAD" ? null : slide.body, { status: 200, headers });
  }
  const m = path.match(/^\/ex\/([^/]+)$/);
  if (!m) throw new StudioError(404, "not found");
  const body = await loadSetJson(env.PACKS, segment(m[1]));
  if (body === null) throw new StudioError(404, "There is no exercise set at this address.");
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "public, max-age=60");
  headers.set("x-content-type-options", "nosniff");
  return new Response(request.method === "HEAD" ? null : body, { status: 200, headers });
}

/** The answer for /studio/* and /ex/*, or null for any other path (worker.ts handles those). */
export async function handleStudio(request: Request, env: Env, ctx: ExecutionContext, deps: StudioDeps = {}): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  const isPublic = path.startsWith("/ex/");
  if (!isPublic && path !== "/studio" && !path.startsWith("/studio/")) return null;

  // The website (the player and the studio) and the extension may call these; no other page may.
  const headers = new Headers({ vary: "Origin" });
  const origin = request.headers.get("origin");
  if (origin) {
    if (!siteOrigins(env).has(origin) && !EXTENSION_ORIGIN_RE.test(origin)) return new Response("origin not allowed", { status: 403, headers });
    headers.set("access-control-allow-origin", origin);
  }
  if (request.method === "OPTIONS") {
    headers.set("access-control-allow-methods", isPublic ? "GET, HEAD, OPTIONS" : "GET, POST, PUT, DELETE, OPTIONS");
    headers.set("access-control-allow-headers", "authorization, content-type");
    headers.set("access-control-max-age", "600");
    return new Response(null, { status: 204, headers });
  }

  const now = (deps.now ?? (() => new Date()))();
  try {
    if (isPublic) return await publicSet(request, env, path, headers);
    if (path === "/studio/me" && request.method === "GET") return await meRoute(request, env, now, headers);
    if (path === "/studio/ai" && request.method === "POST") return await aiRoute(request, env, ctx, now, headers, deps);
    if (path === "/studio/exercises" || path.startsWith("/studio/exercises/")) return await exercisesRoute(request, env, path, now, headers);
    if (path === "/studio/lessons" || path.startsWith("/studio/lessons/")) return await lessonsRoute(request, env, path, now, headers);
    throw new StudioError(404, "not found");
  } catch (err) {
    if (err instanceof StudioError) return json(err.status, { error: err.message, ...err.extra }, headers);
    // The error's name only: a message could carry part of a request.
    console.log(`[studio] ${request.method} ${path} failed (${err instanceof Error ? err.name : "error"})`);
    return json(500, { error: "Internal error" }, headers);
  }
}
