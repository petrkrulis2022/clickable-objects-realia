import { test } from "node:test";
import assert from "node:assert/strict";
import { AiError, type ChatRequest, type Connection } from "@vennmeet/ai";
import type { AnswerMessage, AskMessage } from "../aiProtocol";
import { maskKey, parseStoredAi, statusOf } from "./aiConnection";
import { answerQuestion, testAndSave } from "./liveHelpAi";

const KEY = "sk-ant-api03-abcdefghijklmnop-wxyz";
const CONN: Connection = { provider: "anthropic", apiKey: KEY };
const ask = (over: Partial<AskMessage> = {}): AskMessage => ({ type: "ask", system: "sys", user: "the question", mode: "practice", disclosed: false, ...over });

test("the key is shown back only masked", () => {
  assert.equal(maskKey(KEY), "sk-…wxyz");
  assert.equal(maskKey("short"), "•••");
  const forPopup = statusOf(CONN, true);
  const forTab = statusOf(CONN, false);
  assert.deepEqual(forPopup, { connected: true, provider: "anthropic", label: "Claude (Anthropic)", model: "claude-haiku-5-5", masked: "sk-…wxyz" });
  assert.equal("masked" in forTab, false, "a Meet tab gets no part of the key");
  assert.ok(!JSON.stringify(forPopup).includes(KEY.slice(3, -4)));
  assert.deepEqual(statusOf(null, true), { connected: false });
});

test("only a usable stored connection is read back", () => {
  assert.deepEqual(parseStoredAi({ provider: "openai", apiKey: " sk-1 ", model: "" }), { provider: "openai", apiKey: "sk-1" });
  assert.deepEqual(parseStoredAi({ provider: "gemini", apiKey: "k", model: "gemini-4-carbon" }), { provider: "gemini", apiKey: "k", model: "gemini-4-carbon" });
  assert.equal(parseStoredAi({ provider: "someone-else", apiKey: "k" }), null);
  assert.equal(parseStoredAi({ provider: "openai", apiKey: "  " }), null);
  assert.equal(parseStoredAi(undefined), null);
});

test("a real interview that hasn't been told never reaches the AI, even if the tab asked", async () => {
  let called = false;
  const posted: AnswerMessage[] = [];
  await answerQuestion(ask({ mode: "real", disclosed: false }), new AbortController().signal, (m) => posted.push(m), {
    load: async () => CONN,
    stream: async () => {
      called = true;
      return { text: "", stopped: "end" };
    },
  });
  assert.equal(called, false);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].type, "error");
});

test("a question streams back: quick, short, and the reply so far on each piece", async () => {
  let req: ChatRequest | undefined;
  let usedConn: Connection | undefined;
  const posted: AnswerMessage[] = [];
  await answerQuestion(ask({ mode: "real", disclosed: true }), new AbortController().signal, (m) => posted.push(m), {
    load: async () => CONN,
    stream: async (conn, r) => {
      usedConn = conn;
      req = r;
      r.onText?.("Story: X\n", "Story: X\n");
      r.onText?.("- a", "Story: X\n- a");
      return { text: "Story: X\n- a", stopped: "end" };
    },
  });
  assert.equal(usedConn, CONN);
  assert.equal(req?.effort, "low");
  assert.equal(req?.maxTokens, 1000);
  assert.equal(req?.quick, true);
  assert.equal(req?.system, "sys");
  assert.deepEqual(req?.messages, [{ role: "user", text: "the question" }]);
  assert.deepEqual(posted, [
    { type: "delta", soFar: "Story: X\n" },
    { type: "delta", soFar: "Story: X\n- a" },
    { type: "done", text: "Story: X\n- a", stopped: "end" },
  ]);
});

test("a dropped question says nothing more; a provider error comes back as its short message", async () => {
  const ctrl = new AbortController();
  const posted: AnswerMessage[] = [];
  await answerQuestion(ask(), ctrl.signal, (m) => posted.push(m), {
    load: async () => CONN,
    stream: async (_c, r) => {
      r.onText?.("Story", "Story");
      ctrl.abort();
      throw new AiError("other", "Claude answered with an error (?).");
    },
  });
  assert.deepEqual(posted, [{ type: "delta", soFar: "Story" }]);

  const errors: AnswerMessage[] = [];
  await answerQuestion(ask(), new AbortController().signal, (m) => errors.push(m), {
    load: async () => CONN,
    stream: async () => {
      throw new AiError("rate", "Claude says: too many requests or no credit left.");
    },
  });
  assert.deepEqual(errors, [{ type: "error", kind: "rate", message: "Claude says: too many requests or no credit left." }]);

  const none: AnswerMessage[] = [];
  await answerQuestion(ask(), new AbortController().signal, (m) => none.push(m), { load: async () => null });
  assert.equal(none[0].type, "error");
});

test("a key is saved only after it works; an empty field re-tests the saved key of the same provider", async () => {
  const saved: Connection[] = [];
  const deps = (works: boolean, stored: Connection | null = null) => ({
    load: async () => stored,
    save: async (c: Connection) => void saved.push(c),
    test: async (c: Connection) => (works && c.apiKey ? ({ ok: true } as const) : ({ ok: false, kind: "auth", message: "refused" } as const)),
  });

  assert.deepEqual(await testAndSave({ provider: "openai", apiKey: "bad", model: "" }, deps(false)), { ok: false, kind: "auth", message: "refused" });
  assert.equal(saved.length, 0);

  assert.equal((await testAndSave({ provider: "nobody", apiKey: "k", model: "" }, deps(true))).ok, false);
  assert.equal((await testAndSave({ provider: "openai", apiKey: "  ", model: "" }, deps(true))).ok, false, "nothing to test");

  const reply = await testAndSave({ provider: "anthropic", apiKey: "", model: "claude-sonnet-5-5" }, deps(true, CONN));
  assert.equal(reply.ok, true);
  assert.deepEqual(saved, [{ provider: "anthropic", apiKey: KEY, model: "claude-sonnet-5-5" }]);
  if (reply.ok) assert.deepEqual(reply.status, { connected: true, provider: "anthropic", label: "Claude (Anthropic)", model: "claude-sonnet-5-5", masked: "sk-…wxyz" });

  assert.equal((await testAndSave({ provider: "openai", apiKey: "", model: "" }, deps(true, CONN))).ok, false, "the saved key is for another provider");
});
