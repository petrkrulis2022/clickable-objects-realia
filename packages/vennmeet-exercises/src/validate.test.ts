import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EXAMPLE_SET } from "./examples.js";
import { LIMITS, SET_ID_RE, validateExerciseSet } from "./validate.js";
import type { ExerciseSet } from "./types.js";

const perfect = JSON.parse(readFileSync(new URL("./fixtures/perfect-or-continuous.json", import.meta.url), "utf8"));
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const problemsOf = (v: unknown): string[] => {
  const r = validateExerciseSet(v);
  assert.equal(r.ok, false, "expected problems");
  return r.ok ? [] : r.problems;
};

test("both real lessons pass, all five kinds, and come back unchanged", () => {
  for (const set of [EXAMPLE_SET, perfect]) {
    const r = validateExerciseSet(clone(set));
    assert.ok(r.ok, r.ok ? "" : r.problems.join("\n"));
    assert.deepEqual(r.set, set);
    assert.deepEqual(r.set.tabs.map((t) => t.kind), ["choose", "choose-drag", "drag", "say", "translate"]);
  }
});

test("a minimal set is enough, and strings come back trimmed", () => {
  const r = validateExerciseSet({ title: "  Past simple  ", tabs: [{ kind: "say", title: "Say it", items: [{ before: "I ", answer: " went ", after: " home." }] }] });
  assert.ok(r.ok);
  assert.deepEqual(r.set, { version: 1, title: "Past simple", tabs: [{ kind: "say", title: "Say it", items: [{ before: "I", after: "home.", answer: "went" }] }] });
  // A gap at the end of the sentence: no "after" needed.
  assert.ok(validateExerciseSet({ title: "x", tabs: [{ kind: "drag", title: "t", items: [{ before: "I", answer: "went" }] }] }).ok);
});

test("no HTML anywhere: the player shows text as text, and the validator refuses markup", () => {
  for (const bad of ["<b>went</b>", "went<img src=x onerror=alert(1)>", "a &amp; b", "x &#60; y", "1 > 0"]) {
    const set = clone(EXAMPLE_SET);
    (set.tabs[0].items[0] as { answer: string }).answer = bad;
    assert.match(problemsOf(set).join("\n"), /tabs\[0\]\.items\[0\]\.answer: must be plain text/, bad);
  }
  const set = clone(EXAMPLE_SET);
  set.title = "Simple‮evil";
  assert.match(problemsOf(set)[0], /^set\.title:/);
  const nl = clone(EXAMPLE_SET);
  (nl.tabs[4].items[0] as { prompt: string }).prompt = "line one\nline two";
  assert.match(problemsOf(nl)[0], /prompt: must be one line/);
  // The rule may have lines; it's the one long text.
  assert.ok(validateExerciseSet(clone(EXAMPLE_SET)).ok && EXAMPLE_SET.rule!.includes("\n"));
  // An ampersand on its own is ordinary text.
  const amp = clone(EXAMPLE_SET);
  amp.title = "Rock & roll";
  assert.ok(validateExerciseSet(amp).ok);
});

test("size limits: tabs, items, choices, lengths, all text together", () => {
  const tabs13 = clone(EXAMPLE_SET);
  while (tabs13.tabs.length <= LIMITS.tabs) tabs13.tabs.push(clone(EXAMPLE_SET.tabs[3]));
  assert.match(problemsOf(tabs13)[0], /^set\.tabs: must have 1–12 entries/);
  const items41 = clone(EXAMPLE_SET);
  const t = items41.tabs[3] as { items: unknown[] };
  while (t.items.length <= LIMITS.itemsPerTab) t.items.push(clone(t.items[0]));
  assert.match(problemsOf(items41)[0], /^set\.tabs\[3\]\.items: must have 1–40 entries/);
  const long = clone(EXAMPLE_SET);
  long.title = "x".repeat(LIMITS.title + 1);
  assert.match(problemsOf(long)[0], /set\.title: must be 1–120 characters/);
  const none = clone(EXAMPLE_SET);
  none.tabs = [];
  assert.match(problemsOf(none)[0], /set\.tabs: must have 1–12 entries/);
  const six = clone(EXAMPLE_SET);
  (six.tabs[0] as { choices: string[] }).choices = ["a", "b", "c", "d", "e", "f"];
  assert.match(problemsOf(six).join("\n"), /choices: must have 2–5 entries/);
  // Within every per-field limit, but far too much text in all: 12 tabs x 40 items of long sentences.
  const huge: ExerciseSet = { title: "Big", tabs: [] };
  for (let i = 0; i < 12; i++) {
    huge.tabs.push({ kind: "translate", title: "T", items: Array.from({ length: 40 }, () => ({ prompt: "p".repeat(300), answer: "a".repeat(300) })) });
  }
  assert.match(problemsOf(huge).join("\n"), /set: has too much text/);
});

test("strict: unknown fields, wrong kinds and wrong types are problems, each with its place", () => {
  const extra = clone(EXAMPLE_SET) as unknown as Record<string, unknown>;
  extra.owner = "someone";
  assert.deepEqual(problemsOf(extra), ['set: unknown field "owner"']);
  const kind = clone(EXAMPLE_SET) as unknown as { tabs: { kind: string }[] };
  kind.tabs[1].kind = "match";
  assert.match(problemsOf(kind)[0], /^set\.tabs\[1\]\.kind: must be one of choose, choose-drag, drag, say, translate/);
  const choice = clone(EXAMPLE_SET);
  (choice.tabs[0].items[2] as { choice: number }).choice = 2;
  assert.deepEqual(problemsOf(choice), ["set.tabs[0].items[2].choice: must be the number of the right choice: 0 to 1"]);
  const stray = clone(EXAMPLE_SET);
  (stray.tabs[2].items[0] as { choice?: number }).choice = 0;
  assert.deepEqual(problemsOf(stray), ["set.tabs[2].items[0].choice: only tabs of kind choose and choose-drag have choices"]);
  const words = clone(EXAMPLE_SET) as unknown as { tabs: Record<string, unknown>[] };
  words.tabs[3].extraWords = ["went"];
  assert.deepEqual(problemsOf(words), ['set.tabs[3]: unknown field "extraWords"']);
  assert.deepEqual(problemsOf(null), ["set: must be an object"]);
  assert.deepEqual(problemsOf([]), ["set: must be an object"]);
  assert.match(problemsOf({ title: 5, tabs: "no" }).join("\n"), /set\.title: must be text\nset\.tabs: must be a list/);
  assert.deepEqual(problemsOf({ ...clone(EXAMPLE_SET), version: 2 }), ["set.version: must be 1"]);
  assert.deepEqual(problemsOf({ ...clone(EXAMPLE_SET), id: "../../etc" }), ["set.id: must be 12 characters from 23456789abcdefghjkmnpqrstuvwxyz"]);
  assert.deepEqual(problemsOf({ ...clone(EXAMPLE_SET), studentLanguageCode: "Czech" }), ['set.studentLanguageCode: must be a language code such as "cs" or "pt-BR"']);
  const same = clone(EXAMPLE_SET);
  (same.tabs[0] as { choices: string[] }).choices = ["Simple", "simple"];
  assert.deepEqual(problemsOf(same), ["set.tabs[0].choices: must all be different"]);
});

test("a saved set's id is kept; ids use the readable alphabet", () => {
  const r = validateExerciseSet({ ...clone(EXAMPLE_SET), id: "abc234defghj" });
  assert.ok(r.ok && r.set.id === "abc234defghj");
  assert.ok(SET_ID_RE.test("23456789abcd"));
  for (const bad of ["abc234defgh", "abc234defghjk", "abc234defgh1", "ABC234DEFGHJ", "abc234defgho"]) assert.equal(SET_ID_RE.test(bad), false, bad);
});

test("problems stop at 40, so a garbage upload gets a short answer", () => {
  const set = clone(EXAMPLE_SET);
  for (const tab of set.tabs) for (const item of tab.items as { answer: unknown; tag: unknown }[]) Object.assign(item, { answer: 1, tag: 2 });
  assert.equal(problemsOf(set).length, 40);
});

test("a read tab: a text and questions with 2–4 options and the right one's number; a correct tab: wrong and right sentences", () => {
  const ok = validateExerciseSet({
    title: "More kinds",
    tabs: [
      { kind: "read", title: "Read and choose", text: "One photo a day.\n\nFive years ago a friend challenged me.", items: [
        { question: "Who challenged her?", options: ["a friend", "her son", "her mum", "nobody"], answer: 0, tag: "detail" },
        { question: "Is it a hobby?", options: ["yes", "no"], answer: 0 },
      ] },
      { kind: "correct", title: "Correct the mistake", items: [{ prompt: "If it will rain, we stay.", answer: "If it rains, we'll stay.", accept: ["If it rains, we will stay."] }] },
    ],
  });
  assert.ok(ok.ok, ok.ok ? "" : ok.problems.join(" | "));
  if (ok.ok) {
    assert.equal(ok.set.tabs[0].kind, "read");
    assert.match((ok.set.tabs[0] as { text: string }).text, /\n\nFive years/, "paragraphs are kept");
  }
  const bad = validateExerciseSet({
    title: "x",
    tabs: [{ kind: "read", title: "r", text: "t", items: [
      { question: "q", options: ["a"], answer: 0 },
      { question: "q", options: ["a", "b", "c", "d", "e"], answer: 0 },
      { question: "q", options: ["a", "b"], answer: 2 },
      { question: "q", options: ["a", "A"], answer: 0 },
      { question: "q", options: ["a", "b"], answer: 0, choice: 1 },
    ] }, { kind: "read", title: "no text", items: [{ question: "q", options: ["a", "b"], answer: 1 }] }],
  });
  assert.equal(bad.ok, false);
  const p = bad.ok ? "" : bad.problems.join(" | ");
  assert.match(p, /items\[0\]\.options: must have 2–4 entries/);
  assert.match(p, /items\[1\]\.options: must have 2–4 entries/);
  assert.match(p, /items\[2\]\.answer: must be the number of the right option: 0 to 1/);
  assert.match(p, /items\[3\]\.options: must all be different/);
  assert.match(p, /items\[4\]: unknown field "choice"/);
  assert.match(p, /tabs\[1\]\.text/);
});
