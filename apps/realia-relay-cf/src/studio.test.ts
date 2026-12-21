import { test } from "node:test";
import assert from "node:assert/strict";
import { EXAMPLE_SET, SET_ID_RE, type ExerciseSet } from "@vennmeet/exercises";
import type { Env } from "./env";
import { handleStudio } from "./studio";
import { costUsd, MAX_AI_MESSAGES } from "./studioAi";
import { createTeacherKey, fingerprint } from "./teacherKeys";

/** Just enough of R2 for these tests (text, or bytes for slide images). */
function fakeBucket() {
  const store = new Map<string, { body: string | Uint8Array; customMetadata: Record<string, string>; contentType?: string; uploaded: Date }>();
  const obj = (key: string) => {
    const o = store.get(key)!;
    const text = () => (typeof o.body === "string" ? o.body : new TextDecoder().decode(o.body));
    return {
      key, uploaded: o.uploaded, customMetadata: o.customMetadata, httpMetadata: { contentType: o.contentType }, body: null,
      text: async () => text(), json: async () => JSON.parse(text()),
      arrayBuffer: async () => (typeof o.body === "string" ? new TextEncoder().encode(o.body) : o.body).slice().buffer,
    };
  };
  return {
    store,
    async put(key: string, value: string | Uint8Array, opts?: { customMetadata?: Record<string, string>; httpMetadata?: { contentType?: string } }) {
      store.set(key, { body: typeof value === "string" ? value : new Uint8Array(value), customMetadata: opts?.customMetadata ?? {}, contentType: opts?.httpMetadata?.contentType, uploaded: new Date() });
    },
    async get(key: string) { return store.has(key) ? obj(key) : null; },
    async head(key: string) { return store.has(key) ? obj(key) : null; },
    async delete(keys: string | string[]) { for (const k of Array.isArray(keys) ? keys : [keys]) store.delete(k); },
    async list({ prefix }: { prefix: string }) { return { objects: [...store.keys()].filter((k) => k.startsWith(prefix)).map(obj), truncated: false }; },
  };
}
type Bucket = ReturnType<typeof fakeBucket>;

const MASTER = "master-upload-key-for-tests";
const NOW = new Date("2026-12-13T10:00:00Z");
const SITE = "https://vennmeet.dev";
const EXTENSION = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";

function setup(vars: Partial<Env> = {}) {
  const bucket = fakeBucket();
  const env = { PACKS: bucket as unknown as R2Bucket, UPLOAD_KEY: MASTER, ...vars } as Env;
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p), passThroughOnException() {} } as unknown as ExecutionContext;
  const call = async (method: string, path: string, opts: { key?: string; body?: unknown; origin?: string; headers?: Record<string, string>; anthropic?: typeof fetch } = {}) => {
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
    if (opts.key) headers.authorization = `Bearer ${opts.key}`;
    if (opts.origin) headers.origin = opts.origin;
    let body: string | undefined;
    if (opts.body !== undefined) {
      body = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
      headers["content-type"] ??= "application/json";
    }
    const res = await handleStudio(new Request(`https://relay.vennmeet.dev${path}`, { method, headers, body }), env, ctx, { now: () => NOW, anthropicFetch: opts.anthropic });
    assert.ok(res, `${path} is a studio path`);
    return res;
  };
  return { bucket, env, call, settle: () => Promise.all(pending) };
}

const set = (over: Partial<ExerciseSet> = {}): ExerciseSet => ({ ...JSON.parse(JSON.stringify(EXAMPLE_SET)), ...over });

test("only /studio/* and /ex/* are answered here; the rest goes on to worker.ts", async () => {
  const { env } = setup();
  for (const path of ["/packs", "/health", "/studios", "/exercise", "/billing/status"]) {
    assert.equal(await handleStudio(new Request(`https://relay.vennmeet.dev${path}`), env, {} as ExecutionContext), null, path);
  }
});

test("CORS: the website and the extension may call, with a preflight for the key; any other page may not", async () => {
  const { call } = setup();
  const pre = await call("OPTIONS", "/studio/exercises", { origin: SITE, headers: { "access-control-request-headers": "authorization, content-type" } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("access-control-allow-origin"), SITE);
  assert.match(pre.headers.get("access-control-allow-headers")!, /authorization/);
  assert.match(pre.headers.get("access-control-allow-methods")!, /DELETE/);
  assert.equal((await call("OPTIONS", "/ex/abc234defghj", { origin: SITE })).headers.get("access-control-allow-methods"), "GET, HEAD, OPTIONS");
  assert.equal((await call("GET", "/studio/me", { key: MASTER, origin: EXTENSION })).headers.get("access-control-allow-origin"), EXTENSION);
  assert.equal((await call("GET", "/studio/me", { key: MASTER, origin: "https://evil.example" })).status, 403);
  assert.equal((await call("OPTIONS", "/studio/ai", { origin: "https://evil.example" })).status, 403);
  // Another site origin, from SITE_ORIGINS.
  const local = setup({ SITE_ORIGINS: "https://vennmeet.dev, http://localhost:8799" });
  assert.equal((await local.call("GET", "/ex/abc234defghj", { origin: "http://localhost:8799" })).headers.get("access-control-allow-origin"), "http://localhost:8799");
  // No Origin at all: not a page (curl, a script); the key still decides.
  assert.equal((await call("GET", "/studio/me", { key: MASTER })).status, 200);
});

test("the key: missing or unknown is 401; a pilot key, the master key and a paid key in its time pass; an ended plan doesn't", async () => {
  const { bucket, call } = setup();
  const pilot = (await createTeacherKey(bucket as unknown as R2Bucket, "jana"))!;
  const paidKey = "vmk_paid_for_tests";
  await bucket.put(`keys/${await fingerprint(paidKey)}`, "", { customMetadata: { name: "sub", until: "2027-01-10T00:00:00Z", status: "trialing" } });
  const endedKey = "vmk_ended_for_tests";
  await bucket.put(`keys/${await fingerprint(endedKey)}`, "", { customMetadata: { name: "sub2", until: "2026-12-01T00:00:00Z", status: "canceled" } });

  const missing = await call("GET", "/studio/exercises");
  assert.equal(missing.status, 401);
  assert.match(((await missing.json()) as { error: string }).error, /key is missing/);
  assert.equal((await call("GET", "/studio/exercises", { key: "vmk_nobody" })).status, 401);
  assert.equal((await call("GET", "/studio/exercises", { headers: { authorization: `Basic ${MASTER}` } })).status, 401);
  for (const key of [pilot, MASTER, paidKey]) assert.equal((await call("GET", "/studio/exercises", { key })).status, 200, key);
  assert.equal((await call("GET", "/studio/exercises", { key: endedKey })).status, 403);
  assert.equal((await call("POST", "/studio/ai", { key: endedKey, body: { messages: [{ role: "user", text: "hi" }] } })).status, 403);

  // /studio/me answers an ended plan too, so the studio can say so.
  const me = await call("GET", "/studio/me", { key: endedKey });
  assert.equal(me.status, 200);
  assert.deepEqual(await me.json(), { plan: "paid", until: "2026-12-01T00:00:00Z", status: "canceled", ok: false, ai: { available: false, usedUsd: 0, capUsd: 1, resetsOn: "2027-01-01" } });
  assert.deepEqual(((await (await call("GET", "/studio/me", { key: pilot })).json()) as { plan: string }).plan, "pilot");
  assert.deepEqual(((await (await call("GET", "/studio/me", { key: MASTER })).json()) as { plan: string }).plan, "master");
});

test("exercise sets: save, list your own, open publicly without owner data, delete only your own", async () => {
  const { bucket, call } = setup();
  const jana = (await createTeacherKey(bucket as unknown as R2Bucket, "jana"))!;
  const petr = (await createTeacherKey(bucket as unknown as R2Bucket, "petr"))!;

  const saved = await call("POST", "/studio/exercises", { key: jana, origin: SITE, body: { set: set({ title: "  Přítomný čas  " }) } });
  assert.equal(saved.status, 201);
  assert.equal(saved.headers.get("access-control-allow-origin"), SITE);
  const { id, link } = (await saved.json()) as { id: string; link: string };
  assert.match(id, SET_ID_RE);
  assert.equal(link, `https://vennmeet.dev/x/${id}`);

  // In R2: the checked set with its id; whose it is only in the metadata, as a fingerprint.
  const stored = bucket.store.get(`ex/${id}.json`)!;
  assert.equal(stored.customMetadata.owner, await fingerprint(jana));
  assert.equal(stored.customMetadata.created, NOW.toISOString());
  assert.equal(decodeURIComponent(stored.customMetadata.title), "Přítomný čas");
  assert.ok(!stored.body.includes(jana) && !stored.body.includes(await fingerprint(jana)));

  const pub = await call("GET", `/ex/${id}`, { origin: SITE });
  assert.equal(pub.status, 200);
  assert.equal(pub.headers.get("access-control-allow-origin"), SITE);
  assert.equal(pub.headers.get("cache-control"), "public, max-age=60");
  assert.match(pub.headers.get("content-type")!, /^application\/json/);
  assert.deepEqual(await pub.json(), { ...set({ title: "Přítomný čas" }), id });

  await call("POST", "/studio/exercises", { key: petr, body: { set: set({ title: "Petr's" }) } });
  const list = (await (await call("GET", "/studio/exercises", { key: jana })).json()) as { sets: unknown[] };
  assert.deepEqual(list.sets, [{ id, title: "Přítomný čas", created: NOW.toISOString(), link }]);

  assert.equal((await call("DELETE", `/studio/exercises/${id}`, { key: petr })).status, 403);
  assert.equal((await call("DELETE", `/studio/exercises/abc234defghj`, { key: jana })).status, 404);
  assert.equal((await call("DELETE", `/studio/exercises/../keys`, { key: jana })).status, 404);
  const del = await call("DELETE", `/studio/exercises/${id}`, { key: jana, origin: SITE });
  assert.equal(del.status, 200);
  assert.deepEqual(await del.json(), { id, deleted: true });
  assert.equal((await call("GET", `/ex/${id}`)).status, 404);
  assert.equal((await call("GET", "/ex/not-an-id")).status, 404);
  assert.equal((await call("GET", "/ex/%E0%A4%A")).status, 404, "broken percent-encoding is just not an id");
  assert.equal((await call("DELETE", "/studio/exercises/%E0%A4%A", { key: jana })).status, 404);
  assert.equal((await call("POST", `/ex/${id}`)).status, 404);
});

test("a set that doesn't pass is refused with its problems; the body must be JSON and small", async () => {
  const { bucket, call } = setup();
  const bad = set();
  (bad.tabs[0].items[0] as { answer: string }).answer = "<script>alert(1)</script>";
  const res = await call("POST", "/studio/exercises", { key: MASTER, body: { set: bad } });
  assert.equal(res.status, 422);
  assert.deepEqual(await res.json(), { error: "This exercise set has problems.", problems: ["set.tabs[0].items[0].answer: must be plain text: no HTML (< > or &...;)"] });
  assert.equal((await call("POST", "/studio/exercises", { key: MASTER, body: { title: "no set field" } })).status, 400);
  assert.equal((await call("POST", "/studio/exercises", { key: MASTER, body: "{not json" })).status, 400);
  assert.equal((await call("POST", "/studio/exercises", { key: MASTER, body: { set: set() }, headers: { "content-type": "text/plain" } })).status, 415);
  assert.equal((await call("POST", "/studio/exercises", { key: MASTER, body: JSON.stringify({ set: set(), pad: "x".repeat(300_000) }) })).status, 413);
  assert.equal([...bucket.store.keys()].filter((k) => k.startsWith("ex/")).length, 0);
});

// ---------- VennMeet AI ----------

const PROMPT = "Make six gap sentences about the past continuous for a B1 student.";
const PDF = Buffer.from("%PDF-1.4 coursebook page 42: The past continuous").toString("base64");
const REPLY_PARTS = ["Here is ", "your set: 1. I was walking..."];

function sse(events: object[]): string {
  return events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
}

function reply(opts: { input?: number; output?: number; stop?: string; breakAfterText?: boolean } = {}): string {
  const events: object[] = [
    { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: opts.input ?? 1200, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } },
    { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "sig" } },
    { type: "content_block_stop", index: 0 },
    { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: REPLY_PARTS[0] } },
  ];
  if (opts.breakAfterText) return sse(events) + `event: error\ndata: ${JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } })}\n\n`;
  events.push(
    { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: REPLY_PARTS[1] } },
    { type: "content_block_stop", index: 1 },
    { type: "message_delta", delta: { stop_reason: opts.stop ?? "end_turn", stop_sequence: null }, usage: { output_tokens: opts.output ?? 800 } },
    { type: "message_stop" },
  );
  return sse(events);
}

/** Anthropic, as the SDK sees it through its fetch option. */
function fakeAnthropic(answer: () => Response) {
  const calls: { url: URL; headers: Headers; body: Record<string, unknown> }[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: new URL(String(url)), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
    return answer();
  }) as typeof fetch;
  return { fetch: f, calls };
}
const streamOk = (body = reply()) => () => new Response(body, { status: 200, headers: { "content-type": "text/event-stream", "request-id": "req_test" } });

function events(text: string): Record<string, unknown>[] {
  return text.split("\n\n").filter(Boolean).map((block) => {
    assert.ok(block.startsWith("data: "), block);
    return JSON.parse(block.slice(6));
  });
}

const aiBody = { system: "You write English exercises.", maxTokens: 4000, effort: "low", messages: [{ role: "user", text: PROMPT, files: [{ name: "unit5.pdf", mediaType: "application/pdf", data: PDF }] }] };

test("VennMeet AI: Claude's reply streams back as events, then the stop reason and what it cost", async () => {
  const { call, bucket, settle } = setup({ ANTHROPIC_API_KEY: "sk-ant-test" });
  const jana = (await createTeacherKey(bucket as unknown as R2Bucket, "jana"))!;
  const anthropic = fakeAnthropic(streamOk());
  const res = await call("POST", "/studio/ai", { key: jana, origin: SITE, body: aiBody, anthropic: anthropic.fetch });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "text/event-stream; charset=utf-8");
  assert.equal(res.headers.get("access-control-allow-origin"), SITE);
  const got = events(await res.text());
  await settle();
  assert.deepEqual(got.slice(0, 2), [{ text: REPLY_PARTS[0] }, { text: REPLY_PARTS[1] }]);
  // 1200 input tokens at $0.10/M + 800 output at $0.50/M = $0.00052
  assert.deepEqual(got[2], { done: true, stopped: "end", usage: { inputTokens: 1200, outputTokens: 800, usd: 0.00052, monthUsd: 0.00052, capUsd: 1 } });

  // What went to Anthropic: the model, our key, the effort, and the PDF as a document block before the text.
  assert.equal(anthropic.calls.length, 1);
  const sent = anthropic.calls[0];
  assert.equal(sent.url.pathname, "/v1/messages");
  assert.equal(sent.headers.get("authorization"), "Bearer sk-ant-test");
  assert.equal(sent.body.model, "claude-haiku-5-5");
  assert.equal(sent.body.stream, true);
  assert.equal(sent.body.max_tokens, 4000);
  assert.equal(sent.body.system, "You write English exercises.");
  assert.deepEqual(sent.body.output_config, { effort: "low" });
  assert.deepEqual(sent.body.messages, [
    {
      role: "user",
      content: [
        { type: "document", source: { type: "base64", media_type: "application/pdf", data: PDF }, title: "unit5.pdf" },
        { type: "text", text: PROMPT },
      ],
    },
  ]);

  // The month's counter.
  const usage = JSON.parse(bucket.store.get(`usage/${await fingerprint(jana)}/2026-12.json`)!.body);
  assert.deepEqual(usage, { inputTokens: 1200, outputTokens: 800, usd: 0.00052 });
  const me = (await (await call("GET", "/studio/me", { key: jana })).json()) as { ai: unknown };
  assert.deepEqual(me.ai, { available: true, usedUsd: 0.00052, capUsd: 1, resetsOn: "2027-01-01" });
});

test("privacy: after a VennMeet AI call the bucket holds only the usage counter; no prompt, file or reply is kept or logged", async () => {
  const { call, bucket, settle } = setup({ ANTHROPIC_API_KEY: "sk-ant-test" });
  const jana = (await createTeacherKey(bucket as unknown as R2Bucket, "jana"))!;
  const before = new Set(bucket.store.keys());
  const logged: string[] = [];
  const original = { log: console.log, error: console.error, warn: console.warn, info: console.info, debug: console.debug };
  for (const k of Object.keys(original) as (keyof typeof original)[]) console[k] = (...a: unknown[]) => void logged.push(a.map(String).join(" "));
  try {
    const res = await call("POST", "/studio/ai", { key: jana, body: aiBody, anthropic: fakeAnthropic(streamOk()).fetch });
    await res.text();
    // A call that breaks off half way, and one Anthropic refuses: neither leaves anything else either.
    await (await call("POST", "/studio/ai", { key: jana, body: aiBody, anthropic: fakeAnthropic(streamOk(reply({ breakAfterText: true }))).fetch })).text();
    await call("POST", "/studio/ai", {
      key: jana,
      body: aiBody,
      anthropic: fakeAnthropic(() => new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: `bad: ${PROMPT}` } }), { status: 400, headers: { "content-type": "application/json" } })).fetch,
    });
    await settle();
  } finally {
    Object.assign(console, original);
  }
  const added = [...bucket.store.keys()].filter((k) => !before.has(k));
  assert.deepEqual(added, [`usage/${await fingerprint(jana)}/2026-12.json`]);
  const everything = JSON.stringify([...bucket.store.entries()]);
  for (const secret of [PROMPT, PDF, "unit5.pdf", REPLY_PARTS[0], REPLY_PARTS[1], "You write English exercises."]) {
    assert.ok(!everything.includes(secret), `not stored: ${secret.slice(0, 20)}`);
    assert.ok(!logged.some((l) => l.includes(secret)), `not logged: ${secret.slice(0, 20)}`);
  }
  assert.ok(!logged.some((l) => l.includes("coursebook") || l.includes("bad:")), logged.join("\n"));
});

test("the monthly allowance: checked before the call (402 with the date it starts again), added after", async () => {
  const { call, bucket } = setup({ ANTHROPIC_API_KEY: "sk-ant-test", STUDIO_AI_MONTHLY_USD: "0.50" });
  const jana = (await createTeacherKey(bucket as unknown as R2Bucket, "jana"))!;
  await bucket.put(`usage/${await fingerprint(jana)}/2026-12.json`, JSON.stringify({ inputTokens: 1, outputTokens: 1, usd: 0.5 }));
  const anthropic = fakeAnthropic(streamOk());
  const res = await call("POST", "/studio/ai", { key: jana, body: aiBody, anthropic: anthropic.fetch });
  assert.equal(res.status, 402);
  assert.deepEqual(await res.json(), {
    error: "This month's VennMeet AI allowance is used up. Connect your own AI in Settings, or wait until 1 January 2027.",
    usedUsd: 0.5,
    capUsd: 0.5,
    resetsOn: "2027-01-01",
  });
  assert.equal(anthropic.calls.length, 0, "Anthropic is not called");
  // Last month's spending doesn't count.
  const { call: call2, bucket: b2 } = setup({ ANTHROPIC_API_KEY: "sk-ant-test", STUDIO_AI_MONTHLY_USD: "0.50" });
  const k2 = (await createTeacherKey(b2 as unknown as R2Bucket, "k2"))!;
  await b2.put(`usage/${await fingerprint(k2)}/2026-11.json`, JSON.stringify({ inputTokens: 1, outputTokens: 1, usd: 9 }));
  assert.equal((await call2("POST", "/studio/ai", { key: k2, body: aiBody, anthropic: fakeAnthropic(streamOk()).fetch })).status, 200);
});

test("VennMeet AI refuses clearly: not switched on, malformed, too many messages, too large", async () => {
  const off = setup();
  const r503 = await off.call("POST", "/studio/ai", { key: MASTER, body: aiBody });
  assert.equal(r503.status, 503);
  assert.match(((await r503.json()) as { error: string }).error, /isn't switched on yet/);

  const { call } = setup({ ANTHROPIC_API_KEY: "sk-ant-test" });
  const anthropic = fakeAnthropic(streamOk());
  const send = (body: unknown, headers?: Record<string, string>) => call("POST", "/studio/ai", { key: MASTER, body, headers, anthropic: anthropic.fetch });
  const many = { messages: Array.from({ length: MAX_AI_MESSAGES + 1 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", text: "x" })) };
  const r400 = await send(many);
  assert.equal(r400.status, 400);
  assert.deepEqual(((await r400.json()) as { problems: string[] }).problems, ["messages: a list of 1 to 20 messages"]);
  const problems = async (body: unknown) => ((await (await send(body)).json()) as { problems: string[] }).problems;
  assert.deepEqual(await problems({ messages: [{ role: "assistant", text: "prefill" }] }), ["messages[0]: the first message must be the user's", "messages[0]: the last message must be the user's"]);
  assert.deepEqual(await problems({ messages: [{ role: "user", text: "x", files: [{ name: "a.docx", mediaType: "application/msword", data: "AAAA" }] }] }), ['messages[0].files[0].mediaType: must be "application/pdf"']);
  assert.deepEqual(await problems({ messages: [{ role: "user", text: "x", files: [{ name: "a.pdf", mediaType: "application/pdf", data: "AA\nAA" }] }] }), ["messages[0].files[0].data: base64, without line breaks"]);
  assert.deepEqual(await problems({ messages: [{ role: "user", text: "x" }], effort: "max", maxTokens: 100_000 }), ["maxTokens: a whole number from 1 to 64000", 'effort: "low", "medium" or "high"']);
  assert.deepEqual(await problems({ messages: [{ role: "user", text: "  " }] }), ["messages[0]: needs text or a file"]);
  assert.equal((await send(aiBody, { "content-length": String(21 * 1024 * 1024) })).status, 413);
  assert.equal(anthropic.calls.length, 0);
});

test("when Anthropic says no before answering, the studio gets a plain HTTP error and nothing is counted", async () => {
  const { call, bucket } = setup({ ANTHROPIC_API_KEY: "sk-ant-test" });
  const tooLong = fakeAnthropic(() => new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "prompt is too long: 1200000 tokens > 1000000 maximum" } }), { status: 400, headers: { "content-type": "application/json" } }));
  const r = await call("POST", "/studio/ai", { key: MASTER, body: aiBody, anthropic: tooLong.fetch });
  assert.equal(r.status, 400);
  assert.equal(((await r.json()) as { error: string }).error, "VennMeet AI couldn't take this request: prompt is too long: 1200000 tokens > 1000000 maximum");
  const busy = fakeAnthropic(() => new Response(JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }), { status: 529, headers: { "content-type": "application/json", "x-should-retry": "false" } }));
  const r2 = await call("POST", "/studio/ai", { key: MASTER, body: aiBody, anthropic: busy.fetch });
  assert.equal(r2.status, 503);
  assert.match(((await r2.json()) as { error: string }).error, /busy/);
  assert.equal([...bucket.store.keys()].filter((k) => k.startsWith("usage/")).length, 0);
});

test("a reply that breaks off half way ends with an error event, and the tokens used so far are counted", async () => {
  const { call, bucket, settle } = setup({ ANTHROPIC_API_KEY: "sk-ant-test" });
  const res = await call("POST", "/studio/ai", { key: MASTER, body: aiBody, anthropic: fakeAnthropic(streamOk(reply({ breakAfterText: true }))).fetch });
  assert.equal(res.status, 200);
  const got = events(await res.text());
  await settle();
  assert.deepEqual(got[0], { text: REPLY_PARTS[0] });
  assert.deepEqual(got.at(-1), { error: "VennMeet AI stopped in the middle of its answer. Try again." });
  const usage = JSON.parse(bucket.store.get(`usage/${await fingerprint(MASTER)}/2026-12.json`)!.body);
  assert.equal(usage.inputTokens, 1200);
});

test("a reply cut at max_tokens says so", async () => {
  const { call, settle } = setup({ ANTHROPIC_API_KEY: "sk-ant-test" });
  const res = await call("POST", "/studio/ai", { key: MASTER, body: { messages: [{ role: "user", text: "hi" }] }, anthropic: fakeAnthropic(streamOk(reply({ stop: "max_tokens" }))).fetch });
  const last = events(await res.text()).at(-1) as { stopped: string };
  await settle();
  assert.equal(last.stopped, "length");
});

test("prices: $0.10/$0.50 per million up to 100K input tokens, $0.50/$2.50 for a larger prompt", () => {
  assert.equal(costUsd({ input_tokens: 1_000_000 / 10, output_tokens: 0 }).usd, 0.01, "100K input is still the small rate");
  assert.equal(costUsd({ input_tokens: 100_001, output_tokens: 1000 }).usd, 0.052501, "whole request at the large rate, kept to six decimals");
  assert.equal(costUsd({ input_tokens: 2000, output_tokens: 1000 }).usd, 0.0007);
  assert.deepEqual(costUsd({ input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 1 }).tokens, { inputTokens: 15, outputTokens: 1 });
});

// ---------- lessons for the extension ----------

const DECK = {
  name: "Jana · Simple or continuous?",
  template: "studio-lesson",
  visibility: "private",
  sections: [
    { title: "Plán", cards: [{ kind: "checklist", title: "Kroky · 60 min", items: [{ text: "Rozehřátí · 5 min", done: false }] }] },
    { title: "Rozehřátí", cards: [{ kind: "note", title: "Co říct · 5 min", text: 'Zeptejte se: "What were you doing at eight?"' }, { kind: "list", title: "Klíč", lines: ["1. → was watching"] }] },
  ],
};

test("lessons: save a checked deck, list your own, open and delete only your own", async () => {
  const { bucket, call } = setup();
  const jana = (await createTeacherKey(bucket as unknown as R2Bucket, "jana"))!;
  const petr = (await createTeacherKey(bucket as unknown as R2Bucket, "petr"))!;

  const saved = await call("POST", "/studio/lessons", { key: jana, origin: SITE, body: { lesson: { title: "  Jana · Simple or continuous?  ", deck: { ...DECK, extra: 1 }, exerciseSetId: "abc234defghj" } } });
  assert.equal(saved.status, 201);
  assert.equal(saved.headers.get("access-control-allow-origin"), SITE);
  const { id, title, created } = (await saved.json()) as { id: string; title: string; created: string };
  assert.match(id, SET_ID_RE);
  assert.equal(title, "Jana · Simple or continuous?");
  assert.equal(created, NOW.toISOString());

  // In R2: the checked deck (fresh ids, no unknown fields); whose it is only in the metadata, as a fingerprint.
  const stored = bucket.store.get(`studio/lessons/${id}.json`)!;
  assert.equal(stored.customMetadata.owner, await fingerprint(jana));
  assert.equal(decodeURIComponent(stored.customMetadata.title), "Jana · Simple or continuous?");
  assert.equal(stored.customMetadata.exerciseSetId, "abc234defghj");
  assert.ok(!stored.body.includes(jana) && !stored.body.includes(await fingerprint(jana)) && !stored.body.includes("extra"));

  await call("POST", "/studio/lessons", { key: petr, body: { lesson: { title: "Petr's", deck: DECK } } });
  const list = await call("GET", "/studio/lessons", { key: jana, origin: EXTENSION });
  assert.equal(list.headers.get("access-control-allow-origin"), EXTENSION, "the extension's popup may ask");
  assert.equal(list.headers.get("cache-control"), "no-store");
  assert.deepEqual(await list.json(), { lessons: [{ id, title, created, exerciseSetId: "abc234defghj" }] });

  const one = await call("GET", `/studio/lessons/${id}`, { key: jana, origin: EXTENSION });
  assert.equal(one.status, 200);
  const body = (await one.json()) as { id: string; deck: { name: string; sections: { cards: { id: string; kind: string }[] }[] }; exerciseSetId: string };
  assert.equal(body.id, id);
  assert.equal(body.exerciseSetId, "abc234defghj");
  assert.equal(body.deck.name, DECK.name);
  assert.equal(body.deck.sections[1].cards[0].kind, "note");
  assert.ok(body.deck.sections[1].cards[0].id, "cards have ids");

  assert.equal((await call("GET", `/studio/lessons/${id}`, { key: petr })).status, 403);
  assert.equal((await call("DELETE", `/studio/lessons/${id}`, { key: petr })).status, 403);
  assert.equal((await call("GET", "/studio/lessons/abc234defghj", { key: jana })).status, 404);
  assert.equal((await call("GET", "/studio/lessons/../keys", { key: jana })).status, 404);
  assert.equal((await call("GET", "/studio/lessons/%E0%A4%A", { key: jana })).status, 404);
  assert.equal((await call("GET", "/studio/lessons")).status, 401, "no key, no lessons");
  const del = await call("DELETE", `/studio/lessons/${id}`, { key: jana, origin: SITE });
  assert.deepEqual(await del.json(), { id, deleted: true });
  assert.equal((await call("GET", `/studio/lessons/${id}`, { key: jana })).status, 404);
  assert.deepEqual(await (await call("GET", "/studio/lessons", { key: jana })).json(), { lessons: [] });
});

test("a lesson whose deck doesn't pass the shared validator is refused with its problems; nothing is stored", async () => {
  const { bucket, call } = setup();
  const problems = async (lesson: unknown) => {
    const res = await call("POST", "/studio/lessons", { key: MASTER, body: { lesson } });
    assert.equal(res.status, 422);
    return ((await res.json()) as { problems: string[] }).problems;
  };
  assert.deepEqual(await problems({ title: "x", deck: { ...DECK, sections: [{ title: "A", cards: [{ kind: "slide", text: "y" }] }] } }), ['lesson.deck: Section 1 ("A"), card 1 has kind "slide" — use one of: phrase, list, checklist, number, note, goal']);
  assert.deepEqual(await problems({ title: "x", deck: { ...DECK, visibility: "shared" } }), ['lesson.deck: a lesson\'s deck must be "private" (the teacher\'s own notes)']);
  assert.deepEqual(await problems({ title: "", deck: DECK, exerciseSetId: "nope", more: 1 }), [
    'lesson: unknown field "more"',
    "lesson.title: one line of text, 1 to 200 characters",
    "lesson.exerciseSetId: must be the id of an exercise set (12 characters)",
  ]);
  assert.deepEqual(await problems({ title: "x", deck: { ...DECK, name: "n".repeat(201) } }), ['lesson.deck: The deck\'s "name" is too long (at most 200 characters)']);
  assert.equal((await call("POST", "/studio/lessons", { key: MASTER, body: { deck: DECK } })).status, 400);
  assert.equal((await call("POST", "/studio/lessons", { key: MASTER, body: JSON.stringify({ lesson: { title: "x", deck: DECK }, pad: "x".repeat(300_000) }) })).status, 413);
  assert.equal((await call("POST", "/studio/lessons", { key: MASTER, body: { lesson: { title: "x", deck: DECK } }, headers: { "content-type": "text/plain" } })).status, 415);
  assert.equal([...bucket.store.keys()].filter((k) => k.startsWith("studio/")).length, 0);
});

test("lessons: at most 300 per key", async () => {
  const { bucket, call } = setup();
  const owner = await fingerprint(MASTER);
  const A = "23456789abcdefghjkmnpqrstuvwxyz";
  for (let i = 0; i < 300; i++) {
    const id = `${A[Math.floor(i / A.length)]}${A[i % A.length]}aaaaaaaaaa`;
    await bucket.put(`studio/lessons/${id}.json`, "{}", { customMetadata: { owner, created: NOW.toISOString(), title: "t" } });
  }
  const res = await call("POST", "/studio/lessons", { key: MASTER, body: { lesson: { title: "one more", deck: DECK } } });
  assert.equal(res.status, 409);
  assert.match(((await res.json()) as { error: string }).error, /300 lessons/);
});

// ---------- slides ----------

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3]);
const WEBP = Uint8Array.from([...new TextEncoder().encode("RIFF"), 9, 0, 0, 0, ...new TextEncoder().encode("WEBPVP8 "), 7]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6]);
const dataUrl = (type: string, bytes: Uint8Array) => `data:${type};base64,${Buffer.from(bytes).toString("base64")}`;

async function savedSet(call: ReturnType<typeof setup>["call"], key = MASTER) {
  const res = await call("POST", "/studio/exercises", { key, body: { set: set() } });
  return ((await res.json()) as { id: string }).id;
}

test("slides: the set's owner puts them; the player lists them and gets each image, typed and cached", async () => {
  const { call, bucket } = setup();
  const id = await savedSet(call);
  const put = await call("PUT", `/studio/exercises/${id}/slides`, { key: MASTER, origin: SITE, body: { slides: [
    { title: "Lesson plan", image: dataUrl("image/png", PNG) },
    { title: "The rule", image: dataUrl("image/webp", WEBP) },
    { image: dataUrl("image/jpeg", JPEG) },
  ] } });
  assert.equal(put.status, 200);
  const saved = (await put.json()) as { id: string; slides: { title: string; src: string }[] };
  assert.equal(saved.slides.length, 3);
  assert.deepEqual(saved.slides.map((s) => s.title), ["Lesson plan", "The rule", ""]);

  const list = await call("GET", `/ex/${id}/slides`, { origin: SITE });
  assert.equal(list.status, 200);
  assert.equal(list.headers.get("access-control-allow-origin"), SITE);
  const { slides } = (await list.json()) as { slides: { title: string; src: string }[] };
  assert.deepEqual(slides, saved.slides);
  for (const s of slides) assert.match(s.src, new RegExp(`^/ex/${id}/slides/[0-9a-f]{32}$`));

  const img = await call("GET", slides[1].src);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get("content-type"), "image/webp");
  assert.match(img.headers.get("cache-control")!, /immutable/);
  assert.equal(img.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(new Uint8Array(await img.arrayBuffer()), WEBP);
  // The set itself is unchanged: slides live beside it.
  assert.deepEqual(Object.keys(JSON.parse(await (await call("GET", `/ex/${id}`)).text())).includes("slides"), false);
  assert.equal([...bucket.store.keys()].filter((k) => k.startsWith(`exslides/${id}/`)).length, 3);
});

test("slides: a set without slides lists none; a missing set, a wrong file name, a file the list doesn't name are 404", async () => {
  const { call, bucket } = setup();
  const id = await savedSet(call);
  assert.deepEqual(await (await call("GET", `/ex/${id}/slides`)).json(), { slides: [] });
  assert.equal((await call("GET", "/ex/abc234defghj/slides")).status, 404);
  assert.equal((await call("GET", `/ex/${id}/slides/not-a-hash`)).status, 404);
  const stray = "0123456789abcdef0123456789abcdef";
  await bucket.put(`exslides/${id}/${stray}`, PNG);
  assert.equal((await call("GET", `/ex/${id}/slides/${stray}`)).status, 404, "only files in the set's list are served");
  assert.equal((await call("POST", `/ex/${id}/slides`, { body: {} })).status, 404, "the public side only reads");
});

test("slides: only the key that saved the set may change them; no key, another key and no such set are refused", async () => {
  const { call, env } = setup();
  const id = await savedSet(call);
  const other = (await createTeacherKey(env.PACKS, "anna"))!;
  const body = { slides: [{ image: dataUrl("image/png", PNG) }] };
  assert.equal((await call("PUT", `/studio/exercises/${id}/slides`, { body })).status, 401);
  assert.equal((await call("PUT", `/studio/exercises/${id}/slides`, { key: other, body })).status, 403);
  assert.equal((await call("PUT", "/studio/exercises/abc234defghj/slides", { key: MASTER, body })).status, 404);
  assert.match((await call("OPTIONS", `/studio/exercises/${id}/slides`, { origin: SITE })).headers.get("access-control-allow-methods")!, /PUT/);
});

test("slides: only real PNG, JPEG or WebP images; SVG, HTML, a wrong type, bad base64, too many or too big are refused", async () => {
  const { call, bucket } = setup();
  const id = await savedSet(call);
  const refused = async (slides: unknown, why: RegExp) => {
    const res = await call("PUT", `/studio/exercises/${id}/slides`, { key: MASTER, body: { slides } });
    assert.equal(res.status, 422, String(why));
    const j = (await res.json()) as { problems: string[] };
    assert.ok(j.problems.some((p) => why.test(p)), `${why}: ${j.problems.join(" | ")}`);
  };
  await refused([{ image: `data:image/svg+xml;base64,${Buffer.from("<svg onload=alert(1)>").toString("base64")}` }], /PNG, JPEG or WebP/);
  await refused([{ image: dataUrl("image/png", new TextEncoder().encode("<html><script>alert(1)</script>")) }], /isn't the image\/png/);
  await refused([{ image: dataUrl("image/png", JPEG) }], /isn't the image\/png/);
  await refused([{ image: "data:image/png;base64,***" }], /base64/);
  await refused([{ image: "https://example.com/a.png" }], /data: URL/);
  await refused([{ image: dataUrl("image/png", PNG), extra: 1 }], /unknown field "extra"/);
  await refused([{ title: "a\nb", image: dataUrl("image/png", PNG) }], /title/);
  await refused(Array.from({ length: 31 }, () => ({ image: dataUrl("image/png", PNG) })), /at most 30/);
  const big = new Uint8Array(1_600_000); big.set(PNG);
  await refused([{ image: dataUrl("image/png", big) }], /at most 1500 KB/);
  assert.equal([...bucket.store.keys()].filter((k) => k.startsWith("exslides/")).length, 0, "nothing stored");
});

test("slides: putting new ones replaces the old (unused images go); an empty list or deleting the set takes them all away", async () => {
  const { call, bucket } = setup();
  const id = await savedSet(call);
  const files = () => [...bucket.store.keys()].filter((k) => k.startsWith(`exslides/${id}`)).sort();
  await call("PUT", `/studio/exercises/${id}/slides`, { key: MASTER, body: { slides: [{ image: dataUrl("image/png", PNG) }, { image: dataUrl("image/jpeg", JPEG) }] } });
  assert.equal(files().length, 3);
  await call("PUT", `/studio/exercises/${id}/slides`, { key: MASTER, body: { slides: [{ image: dataUrl("image/jpeg", JPEG) }, { image: dataUrl("image/webp", WEBP) }] } });
  const now = (await (await call("GET", `/ex/${id}/slides`)).json()) as { slides: { src: string }[] };
  assert.equal(now.slides.length, 2);
  assert.equal(files().length, 3, "the PNG went; the JPEG stayed; the WebP came");
  assert.equal((await call("PUT", `/studio/exercises/${id}/slides`, { key: MASTER, body: { slides: [] } })).status, 200);
  assert.deepEqual(files(), []);
  await call("PUT", `/studio/exercises/${id}/slides`, { key: MASTER, body: { slides: [{ image: dataUrl("image/png", PNG) }] } });
  assert.equal((await call("DELETE", `/studio/exercises/${id}`, { key: MASTER })).status, 200);
  assert.deepEqual(files(), [], "deleting the set deletes its slides");
});
