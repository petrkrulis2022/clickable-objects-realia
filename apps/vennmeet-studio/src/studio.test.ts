import { test } from "node:test";
import assert from "node:assert/strict";
import { EXAMPLE_SET } from "@vennmeet/exercises";
import { activeChoice, cantReadPdfs, maskKey, ownAi, parseAiSettings, vennmeetAi, VennmeetAiError } from "./ai";
import { longDate, wrap } from "./background";
import { C } from "./copy";
import { initialLang } from "./i18n";
import { classifyImport } from "./importFile";
import { pieces } from "./narrative";
import { LIVE_RELAY, Relay, RelayError, relayBase } from "./relay";
import { cleanTitle, fitSize, slideFileKind, SLIDE_H, SLIDE_W } from "./slides";
import { makeStore, STORE_KEYS } from "./store";

const sse = (events: object[]) => events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");

function fakeFetch(answer: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return answer(String(url), init);
  }) as typeof fetch;
  return { f, calls };
}

// ---------- what the browser keeps ----------

test("the browser keeps only the language, the VennMeet key and the AI choice; nothing else can be written", () => {
  assert.deepEqual([...STORE_KEYS], ["vm-lang", "vm-studio-key", "vm-studio-ai"]);
  const data = new Map<string, string>();
  const s = makeStore(() => ({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) }));
  s.set("vm-studio-key", "vmk_1");
  assert.equal(s.get("vm-studio-key"), "vmk_1");
  for (const k of ["vm-studio-materials", "materials", "chat", "lesson"]) assert.throws(() => s.set(k as never, "x"), /doesn't keep/);
  s.remove("vm-studio-key");
  assert.equal(data.size, 0);
  const broken = makeStore(() => ({ getItem: () => { throw new Error("off"); }, setItem: () => { throw new Error("off"); }, removeItem: () => {} }));
  assert.equal(broken.get("vm-lang"), null);
  assert.doesNotThrow(() => broken.set("vm-lang", "cs"));
});

// ---------- VennMeet AI through the relay ----------

test("VennMeet AI: the teacher's VennMeet key as Bearer, the request as the relay takes it, the reply streamed back", async () => {
  const usage: unknown[] = [];
  const { f, calls } = fakeFetch(() => new Response(sse([{ text: "Hello " }, { text: "Jana" }, { done: true, stopped: "end", usage: { monthUsd: 0.12, capUsd: 1 } }]), { status: 200, headers: { "content-type": "text/event-stream" } }));
  const llm = vennmeetAi("https://relay.vennmeet.dev", "vmk_key", { fetch: f, onUsage: (u) => usage.push(u) });
  const seen: string[] = [];
  const reply = await llm.chat({ system: "sys", messages: [{ role: "user", text: "hi", files: [{ name: "a.pdf", mediaType: "application/pdf", data: "AAAA" }] }], maxTokens: 100, effort: "low", onText: (_d, so) => seen.push(so) });
  assert.deepEqual(reply, { text: "Hello Jana", stopped: "end" });
  assert.deepEqual(seen, ["Hello ", "Hello Jana"]);
  assert.deepEqual(usage, [{ monthUsd: 0.12, capUsd: 1 }]);
  assert.equal(calls[0].url, "https://relay.vennmeet.dev/studio/ai");
  assert.equal(new Headers(calls[0].init!.headers).get("authorization"), "Bearer vmk_key");
  assert.deepEqual(JSON.parse(String(calls[0].init!.body)), { system: "sys", messages: [{ role: "user", text: "hi", files: [{ name: "a.pdf", mediaType: "application/pdf", data: "AAAA" }] }], maxTokens: 100, effort: "low" });
});

test("VennMeet AI: a length stop is passed on; 402 and 503 carry what the studio needs; a broken stream is an error", async () => {
  const cut = vennmeetAi("https://r", "k", { fetch: fakeFetch(() => new Response(sse([{ text: "{" }, { done: true, stopped: "length", usage: {} }]))).f });
  assert.equal((await cut.chat({ messages: [{ role: "user", text: "x" }] })).stopped, "length");
  const used = vennmeetAi("https://r", "k", { fetch: fakeFetch(() => Response.json({ error: "used up", usedUsd: 1, capUsd: 1, resetsOn: "2027-01-01" }, { status: 402 })).f });
  await assert.rejects(used.chat({ messages: [{ role: "user", text: "x" }] }), (e: unknown) => e instanceof VennmeetAiError && e.status === 402 && e.body.resetsOn === "2027-01-01");
  const off = vennmeetAi("https://r", "k", { fetch: fakeFetch(() => Response.json({ error: "VennMeet AI isn't switched on yet." }, { status: 503 })).f });
  await assert.rejects(off.chat({ messages: [{ role: "user", text: "x" }] }), (e: unknown) => e instanceof VennmeetAiError && e.status === 503 && /switched on/.test(e.message));
  const broke = vennmeetAi("https://r", "k", { fetch: fakeFetch(() => new Response(sse([{ text: "half" }, { error: "VennMeet AI stopped in the middle of its answer. Try again." }]))).f });
  await assert.rejects(broke.chat({ messages: [{ role: "user", text: "x" }] }), /stopped in the middle/);
  const ended = vennmeetAi("https://r", "k", { fetch: fakeFetch(() => new Response(sse([{ text: "half" }]))).f });
  await assert.rejects(ended.chat({ messages: [{ role: "user", text: "x" }] }), /stopped in the middle/);
});

test("the teacher's own AI: its key goes only to the provider, never to the relay", async () => {
  const { f, calls } = fakeFetch(() => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, { status: 200 }));
  const llm = ownAi({ provider: "openai", apiKey: "sk-own-key-123", model: "" }, { fetch: f });
  assert.equal((await llm.chat({ messages: [{ role: "user", text: "hi" }] })).text, "ok");
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0].url).origin, "https://api.openai.com");
  assert.ok(!calls.some((c) => c.url.includes("vennmeet")));
});

test("the AI choice: saved own AI, VennMeet AI, nothing; Grok and PDFs", () => {
  const own = { provider: "anthropic" as const, model: "", apiKey: "sk-ant-1234567890" };
  assert.deepEqual(parseAiSettings(JSON.stringify({ mode: "own", own })), { mode: "own", own });
  assert.deepEqual(parseAiSettings(JSON.stringify({ mode: "own" })), { mode: "vennmeet" }, "own without a key falls back");
  assert.equal(parseAiSettings("{broken"), null);
  assert.deepEqual(activeChoice({ mode: "own", own }, true), { mode: "own", ...own });
  assert.deepEqual(activeChoice(null, true), { mode: "vennmeet" });
  assert.equal(activeChoice(null, false), null);
  assert.equal(maskKey("sk-ant-1234567890"), "sk-…7890");
  const pdf = [{ kind: "pdf" as const, name: "a.pdf", data: "AAAA" }];
  assert.equal(cantReadPdfs({ mode: "own", provider: "xai", model: "", apiKey: "k" }, pdf), true);
  assert.equal(cantReadPdfs({ mode: "own", provider: "xai", model: "", apiKey: "k" }, [{ kind: "text", name: "t", text: "x" }]), false);
  assert.equal(cantReadPdfs({ mode: "own", provider: "gemini", model: "", apiKey: "k" }, pdf), false);
  assert.equal(cantReadPdfs({ mode: "vennmeet" }, pdf), false);
});

// ---------- the relay ----------

test("the relay: always the live one on vennmeet.dev; ?relay= picks a local one only on localhost", () => {
  assert.equal(relayBase({ hostname: "vennmeet.dev", search: "?relay=http://localhost:8821" }), LIVE_RELAY);
  assert.equal(relayBase({ hostname: "localhost", search: "?relay=http://localhost:8821" }), "http://localhost:8821");
  assert.equal(relayBase({ hostname: "127.0.0.1", search: "?relay=https://evil.example" }), "http://localhost:8787");
  assert.equal(relayBase({ hostname: "localhost", search: "" }), "http://localhost:8787");
});

test("relay calls carry the key as Bearer; refusals keep their status and problems; a public set is checked again", async () => {
  const { f, calls } = fakeFetch((url) =>
    url.endsWith("/studio/lessons")
      ? Response.json({ error: "This lesson has problems.", problems: ["lesson.deck: x"] }, { status: 422 })
      : url.includes("/ex/")
        ? Response.json({ ...EXAMPLE_SET, tabs: [] })
        : Response.json({ sets: [] }),
  );
  const relay = new Relay("https://relay.vennmeet.dev", "vmk_k", f);
  assert.deepEqual(await relay.listSets(), []);
  assert.equal(new Headers(calls[0].init!.headers).get("authorization"), "Bearer vmk_k");
  await assert.rejects(relay.sendLesson({ title: "t", deck: {} as never }), (e: unknown) => e instanceof RelayError && e.status === 422 && e.problems[0] === "lesson.deck: x");
  await assert.rejects(relay.getSet("abc234defghj"), (e: unknown) => e instanceof RelayError && e.problems[0].startsWith("set.tabs"));
  assert.equal(new Headers(calls[2].init!.headers).get("authorization"), null, "the public set is fetched without the key");
  const offline = new Relay("https://r", "k", (() => Promise.reject(new TypeError("offline"))) as typeof fetch);
  await assert.rejects(offline.me(), (e: unknown) => e instanceof RelayError && e.status === 0);
});

// ---------- import ----------

test("an imported file: a deck through the shared validator, a set through the exercise validator, anything else refused", () => {
  const deck = classifyImport(JSON.stringify({ name: "Conditionals", sections: [{ title: "A", cards: [{ kind: "note", title: "Say", text: '"Hi"' }] }] }));
  assert.equal(deck.kind, "deck");
  assert.equal(classifyImport(JSON.stringify(EXAMPLE_SET)).kind, "set");
  assert.deepEqual(classifyImport(JSON.stringify({ name: "x", sections: [{ title: "A", cards: [{ kind: "slide" }] }] })), { kind: "bad", what: "deck", problems: ['Section 1 ("A"), card 1 has kind "slide" — use one of: phrase, list, checklist, number, note, goal'] });
  assert.equal(classifyImport(JSON.stringify({ name: "x", visibility: "shared", sections: [{ title: "A", cards: [] }] })).kind, "bad");
  const badSet = classifyImport(JSON.stringify({ ...EXAMPLE_SET, title: "<b>x</b>" }));
  assert.ok(badSet.kind === "bad" && badSet.what === "set" && /plain text/.test(badSet.problems[0]));
  assert.equal(classifyImport("{nope").kind, "notjson");
  assert.equal(classifyImport("[1,2]").kind, "unknown");
  assert.equal(classifyImport('{"hello": 1}').kind, "unknown");
});

// ---------- words ----------

test("every word the studio shows is there in Czech and in English", () => {
  const walk = (v: unknown, path: string) => {
    if (typeof v === "function") return walk((v as (...a: unknown[]) => unknown)("1", "2"), path);
    if (v && typeof v === "object" && "cs" in v && "en" in v) {
      const b = v as { cs: string; en: string };
      assert.ok(b.cs.trim() && b.en.trim(), `${path} has both languages`);
      return;
    }
    if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
  };
  walk(C, "C");
  assert.match(C.neverCopies.en, /writes new exercises that practise the same language; it never copies the book/);
  assert.match(C.grokPdf.en, /^Grok can't read PDFs sent like this\. Choose another provider, or paste the text\.$/);
  assert.match(C.ownKeyStays("Claude").en, /never sent to VennMeet/);
  assert.equal(initialLang(null, "cs-CZ"), "cs");
  assert.equal(initialLang(null, "sk"), "cs");
  assert.equal(initialLang(null, "de-DE"), "en");
  assert.equal(initialLang("en", "cs-CZ"), "en");
});

test("narrative: said aloud in quotes, the answer after →, a slide cue", () => {
  assert.deepEqual(pieces('Ask: "What were you doing?" → was doing'), [
    { text: "Ask: ", kind: "plain" },
    { text: '"What were you doing?"', kind: "say" },
    { text: " ", kind: "plain" },
    { text: "→ was doing", kind: "answer" },
  ]);
  assert.deepEqual(pieces("CHANGE TO SLIDE 2"), [{ text: "CHANGE TO SLIDE 2", kind: "cue" }]);
});

test("the background: words wrapped to a width, the date in words", () => {
  assert.deepEqual(wrap((s) => s.length, "Past simple or past continuous", 12), ["Past simple", "or past", "continuous"]);
  assert.equal(longDate("2026-12-14"), "Monday 14 December 2026");
  assert.equal(longDate(""), "");
});

test("slides: pages fill 1920 × 1080 keeping their shape; pictures are never made larger; titles are one short line", () => {
  assert.deepEqual(fitSize(720, 405, true), { width: SLIDE_W, height: SLIDE_H }, "a 16:9 PDF page (points) fills the slide");
  assert.deepEqual(fitSize(612, 792, true), { width: 835, height: SLIDE_H }, "a portrait page fits the height");
  assert.deepEqual(fitSize(800, 600, false), { width: 800, height: 600 }, "a small picture stays its size");
  assert.deepEqual(fitSize(4000, 3000, false), { width: 1440, height: SLIDE_H });
  assert.deepEqual(fitSize(0, 0, true), { width: SLIDE_W, height: SLIDE_H });
  assert.equal(cleanTitle("  The rule\n of  thumb  "), "The rule of thumb");
  assert.equal(cleanTitle("x".repeat(100)).length, 80);
  assert.equal(slideFileKind({ name: "Lesson.PDF", type: "" }), "pdf");
  assert.equal(slideFileKind({ name: "a.png", type: "image/png" }), "image");
  assert.equal(slideFileKind({ name: "photo.jpeg", type: "" }), "image");
  assert.equal(slideFileKind({ name: "a.svg", type: "image/svg+xml" }), null, "no SVG: the relay takes PNG, JPEG and WebP only");
  assert.equal(slideFileKind({ name: "slides.pptx", type: "" }), null);
});

test("slides: saved with the key to the set's own address; empty titles left out; read back without the key", async () => {
  const { f, calls } = fakeFetch((url) =>
    url.endsWith("/slides") && !url.includes("/studio/")
      ? Response.json({ slides: [{ title: "Plan", src: "/ex/abcdefghjkmn/slides/0123456789abcdef0123456789abcdef" }] })
      : Response.json({ id: "abcdefghjkmn", slides: [] }),
  );
  const relay = new Relay("https://relay.vennmeet.dev", "vmk_key", f);
  await relay.putSlides("abcdefghjkmn", [{ title: "Plan", image: "data:image/webp;base64,AAAA" }, { title: "", image: "data:image/webp;base64,BBBB" }]);
  assert.equal(calls[0].url, "https://relay.vennmeet.dev/studio/exercises/abcdefghjkmn/slides");
  assert.equal(calls[0].init!.method, "PUT");
  assert.equal(new Headers(calls[0].init!.headers).get("authorization"), "Bearer vmk_key");
  assert.deepEqual(JSON.parse(String(calls[0].init!.body)), { slides: [{ title: "Plan", image: "data:image/webp;base64,AAAA" }, { image: "data:image/webp;base64,BBBB" }] });
  const saved = await relay.getSlides("abcdefghjkmn");
  assert.equal(saved[0].title, "Plan");
  assert.equal(new Headers(calls[1].init!.headers).get("authorization"), null, "the public list needs no key");
  await assert.rejects(relay.slideBlob("https://evil.example/x.png"), RelayError, "only a slide address on the relay is fetched");
});
