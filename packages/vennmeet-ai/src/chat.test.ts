import { test } from "node:test";
import assert from "node:assert/strict";
import { AiError, streamChat, testConnection, type ChatRequest } from "./chat";
import { PROVIDERS } from "./providers";
import { bodyFrom, sseData } from "./sse";

interface Seen { url: string; headers: Record<string, string>; body: any }

function fakeFetch(reply: string, status = 200, contentType = "text/event-stream") {
  const seen: Seen[] = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : new Request(String(input), init);
    const headers: Record<string, string> = {};
    req.headers.forEach((v, k) => (headers[k] = v));
    const text = await req.text();
    seen.push({ url: req.url, headers, body: text ? JSON.parse(text) : null });
    return new Response(status === 200 ? bodyFrom(reply) : reply, { status, headers: { "content-type": status === 200 ? contentType : "application/json" } });
  }) as typeof fetch;
  return { f, seen };
}

const KEY = "sk-test-0000-not-a-real-key";
const ask: ChatRequest = { system: "Be brief.", messages: [{ role: "user", text: "Hello?" }], maxTokens: 100 };

test("SSE: events split across chunks, CRLF, comments and multi-line data", async () => {
  const out: string[] = [];
  for await (const d of sseData(bodyFrom(": keep-alive\r\ndata: {\"a\":1}\r\n\r\nevent: x\ndata: line1\ndata: line2\n\ndata: [DONE]", 3))) out.push(d);
  assert.deepEqual(out, ['{"a":1}', "line1\nline2", "[DONE]"]);
});

test("OpenAI: the key goes to api.openai.com only, system as developer, max_completion_tokens, streamed text", async () => {
  const { f, seen } = fakeFetch('data: {"choices":[{"delta":{"content":"Hi"}}]}\n\ndata: {"choices":[{"delta":{"content":" there"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  const pieces: string[] = [];
  const r = await streamChat({ provider: "openai", apiKey: KEY }, { ...ask, onText: (d) => pieces.push(d) }, { fetch: f });
  assert.deepEqual(r, { text: "Hi there", stopped: "end" });
  assert.deepEqual(pieces, ["Hi", " there"]);
  assert.equal(seen[0].url, "https://api.openai.com/v1/chat/completions");
  assert.equal(seen[0].headers.authorization, `Bearer ${KEY}`);
  assert.equal(seen[0].body.model, "gpt-6-luna");
  assert.equal(seen[0].body.max_completion_tokens, 100);
  assert.equal(seen[0].body.max_tokens, undefined);
  assert.deepEqual(seen[0].body.messages[0], { role: "developer", content: "Be brief." });
});

test("OpenRouter, Meta and xAI use their own addresses and max_tokens", async () => {
  for (const [provider, url] of [["openrouter", "https://openrouter.ai/api/v1/chat/completions"], ["meta", "https://api.meta.ai/v1/chat/completions"], ["xai", "https://api.x.ai/v1/chat/completions"]] as const) {
    const { f, seen } = fakeFetch('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"length"}]}\n\n');
    const r = await streamChat({ provider, apiKey: KEY, model: "some-model" }, ask, { fetch: f });
    assert.deepEqual(r, { text: "ok", stopped: "length" }, provider);
    assert.equal(seen[0].url, url);
    assert.equal(seen[0].body.max_tokens, 100);
    assert.equal(seen[0].body.model, "some-model");
    assert.equal(seen[0].body.messages[0].role, "system");
  }
});

test("a PDF goes inline as a file part where the provider reads one; xAI is told to send text instead", async () => {
  const pdf = { name: "unit5.pdf", mediaType: "application/pdf" as const, data: "JVBERi0x" };
  const { f, seen } = fakeFetch('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n');
  await streamChat({ provider: "openrouter", apiKey: KEY }, { messages: [{ role: "user", text: "Plan a lesson", files: [pdf] }] }, { fetch: f });
  assert.deepEqual(seen[0].body.messages[0].content[0], { type: "file", file: { filename: "unit5.pdf", file_data: "data:application/pdf;base64,JVBERi0x" } });
  await assert.rejects(streamChat({ provider: "xai", apiKey: KEY }, { messages: [{ role: "user", text: "x", files: [pdf] }] }, { fetch: f }), (e: AiError) => e.kind === "unsupported");
});

test("Gemini: x-goog-api-key, no Api-Revision header, systemInstruction, inlineData, streamed parts", async () => {
  const { f, seen } = fakeFetch('data: {"candidates":[{"content":{"parts":[{"text":"Hel"}]}}]}\n\ndata: {"candidates":[{"content":{"parts":[{"text":"lo"}]},"finishReason":"STOP"}]}\n\n');
  const r = await streamChat({ provider: "gemini", apiKey: KEY }, { ...ask, messages: [{ role: "user", text: "Hi", files: [{ name: "a.pdf", mediaType: "application/pdf", data: "QUJD" }] }] }, { fetch: f });
  assert.deepEqual(r, { text: "Hello", stopped: "end" });
  assert.equal(seen[0].url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:streamGenerateContent?alt=sse");
  assert.equal(seen[0].headers["x-goog-api-key"], KEY);
  assert.equal(seen[0].headers["api-revision"], undefined);
  assert.equal(seen[0].headers.authorization, undefined);
  assert.deepEqual(seen[0].body.systemInstruction, { parts: [{ text: "Be brief." }] });
  assert.deepEqual(seen[0].body.contents[0].parts[0], { inlineData: { mimeType: "application/pdf", data: "QUJD" } });
});

test("Claude (SDK): browser-access header, the key, effort, document block, streamed text", async () => {
  const events = [
    { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, output_tokens: 0 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Story: none" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "\n- Be honest" } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 6 } },
    { type: "message_stop" },
  ];
  const { f, seen } = fakeFetch(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""));
  const r = await streamChat(
    { provider: "anthropic", apiKey: KEY },
    { system: "Cues.", effort: "low", messages: [{ role: "user", text: "Q", files: [{ name: "a.pdf", mediaType: "application/pdf", data: "QUJD" }] }] },
    { fetch: f },
  );
  assert.deepEqual(r, { text: "Story: none\n- Be honest", stopped: "end" });
  assert.equal(seen[0].url, "https://api.anthropic.com/v1/messages");
  // The SDK (1.18) sends the key as a Bearer token; older ones used x-api-key. Either way, only to Anthropic.
  assert.ok(seen[0].headers.authorization === `Bearer ${KEY}` || seen[0].headers["x-api-key"] === KEY);
  assert.equal(seen[0].headers["anthropic-dangerous-direct-browser-access"], "true");
  assert.equal(seen[0].body.model, "claude-haiku-5-5");
  assert.deepEqual(seen[0].body.output_config, { effort: "low" });
  assert.equal(seen[0].body.system, "Cues.");
  assert.deepEqual(seen[0].body.messages[0].content[0], { type: "document", source: { type: "base64", media_type: "application/pdf", data: "QUJD" } });
});

test("errors say what to do and never contain the key", async () => {
  const cases: [number, string][] = [[401, "auth"], [429, "rate"], [400, "bad"], [500, "other"]];
  for (const [status, kind] of cases) {
    const { f } = fakeFetch(JSON.stringify({ error: { message: "nope" } }), status);
    const res = await testConnection({ provider: "openai", apiKey: KEY }, { fetch: f });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.kind, kind, String(status));
      assert.ok(!res.message.includes(KEY));
    }
  }
  const down = (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch;
  const res = await testConnection({ provider: "gemini", apiKey: KEY }, { fetch: down });
  assert.equal(res.ok === false && res.kind, "network");
  const empty = await testConnection({ provider: "meta", apiKey: "  " });
  assert.equal(empty.ok === false && empty.kind, "auth");
});

test("every provider has a default model and a key page", () => {
  assert.equal(PROVIDERS.length, 6);
  for (const p of PROVIDERS) {
    assert.ok(p.defaultModel && p.keyPage.startsWith("https://"), p.id);
    assert.ok(p.models.includes(p.defaultModel), p.id);
  }
});

test("a stopped request is reported as stopped, not as an error from the provider", async () => {
  const ctrl = new AbortController();
  const f = (async (_u: unknown, init?: RequestInit) => {
    ctrl.abort();
    const err = new Error("aborted");
    err.name = "AbortError";
    if (init?.signal?.aborted) throw err;
    throw err;
  }) as typeof fetch;
  for (const provider of ["openai", "gemini", "anthropic"] as const) {
    await assert.rejects(streamChat({ provider, apiKey: KEY }, { ...ask, signal: ctrl.signal }, { fetch: f }), (e: AiError) => e.kind === "aborted", provider);
  }
});

test("reasoning effort: OpenRouter's own setting; OpenAI's field, dropped once if the model refuses it", async () => {
  const ok = 'data: {"choices":[{"delta":{"content":"ok"}}]}\n\n';
  const a = fakeFetch(ok);
  await streamChat({ provider: "openrouter", apiKey: KEY }, { ...ask, quick: true }, { fetch: a.f });
  assert.deepEqual(a.seen[0].body.reasoning, { effort: "low" });
  assert.equal(a.seen[0].body.reasoning_effort, undefined);

  const seen: any[] = [];
  const refusing = (async (_u: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    seen.push(body);
    if ("reasoning_effort" in body) return new Response(JSON.stringify({ error: { message: "Unsupported parameter: 'reasoning_effort' is not supported with this model." } }), { status: 400 });
    return new Response(bodyFrom(ok), { status: 200 });
  }) as typeof fetch;
  const r = await streamChat({ provider: "openai", apiKey: KEY }, { ...ask, effort: "low" }, { fetch: refusing });
  assert.equal(r.text, "ok");
  assert.equal(seen.length, 2);
  assert.equal(seen[1].reasoning_effort, undefined);

  const b = fakeFetch(JSON.stringify({ error: { message: "model not found" } }), 400);
  await assert.rejects(streamChat({ provider: "openai", apiKey: KEY }, { ...ask, effort: "low" }, { fetch: b.f }), (e: AiError) => e.kind === "bad");
  assert.equal(b.seen.length, 1, "other 400s are not retried");
});

test("quick: Claude Haiku answers without thinking; other Claude models only get low effort", async () => {
  const events = [
    { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "x", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } },
    { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } },
    { type: "message_stop" },
  ];
  const sse = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
  const h = fakeFetch(sse);
  await streamChat({ provider: "anthropic", apiKey: KEY }, { ...ask, quick: true, effort: "low" }, { fetch: h.f });
  assert.deepEqual(h.seen[0].body.thinking, { type: "disabled" });
  const o = fakeFetch(sse);
  await streamChat({ provider: "anthropic", apiKey: KEY, model: "claude-opus-5-5" }, { ...ask, quick: true, effort: "low" }, { fetch: o.f });
  assert.equal(o.seen[0].body.thinking, undefined);
  assert.deepEqual(o.seen[0].body.output_config, { effort: "low" });
});
