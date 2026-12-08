import { test } from "node:test";
import assert from "node:assert/strict";
import type { Card } from "@vennmeet/shared";
import { cardNarrative, splitNarrative } from "./narrative";

const spoken = (segs: { text: string; spoken: boolean }[] | null) => (segs ?? []).filter((s) => s.spoken).map((s) => s.text);

test("text in straight double quotes is narrative, quotes kept; the rest is plain", () => {
  const segs = splitNarrative('Check: "If I have time, I\'ll call you." Real? Yes.');
  assert.deepEqual(spoken(segs), ['"If I have time, I\'ll call you."']);
  assert.equal(segs!.map((s) => s.text).join(""), 'Check: "If I have time, I\'ll call you." Real? Yes.', "nothing is lost");
});

test("curly quotes count too, and a line can hold several quotes", () => {
  assert.deepEqual(spoken(splitNarrative("Say “one” then “two”.")), ["“one”", "“two”"]);
});

test("apostrophes are never quotes", () => {
  assert.deepEqual(spoken(splitNarrative("I'd have known — she'd said so.")), []);
});

test("an answer key after → is never narrative", () => {
  const segs = splitNarrative('1. If I ___ (leave) earlier → "had left" / wouldn\'t have missed');
  assert.deepEqual(spoken(segs), []);
});

test("an unbalanced quote makes the whole card plain, not the rest of the tab", () => {
  assert.equal(splitNarrative('He said "hello and left.'), null);
  const card: Card = { id: "c", kind: "list", title: "t", lines: ['"Fine line."', 'Broken "line'] };
  assert.ok(cardNarrative(card).every((segs) => segs.every((s) => !s.spoken)));
});

test("a phrase card is narrative in full, quoted or not", () => {
  const card: Card = { id: "c", kind: "phrase", title: "CCQ", text: 'Did I pass? (No.) "Can I change it?"' };
  assert.deepEqual(cardNarrative(card), [[{ text: 'Did I pass? (No.) "Can I change it?"', spoken: true }]]);
});

// --- Acceptance, on cards from the "Conditionals – 1 Dec" deck. ---

test("3rd: intro — the lead-in story and the CCQ are narrative; the form and the modal list are not", () => {
  const leadIn: Card = {
    id: "a",
    kind: "note",
    title: "Open with this",
    text: '"Have you ever wished that a situation in the past had been different? Something you said, or something you didn\'t say yes to." Then your own example: "Last month I left the house too late and I missed my flight. I can\'t change it now — but English has a tense just for this feeling."',
  };
  const [segs] = cardNarrative(leadIn);
  assert.equal(spoken(segs).length, 2);
  assert.deepEqual(segs.filter((s) => !s.spoken).map((s) => s.text.trim()), ["Then your own example:"]);

  const ccq: Card = { id: "b", kind: "phrase", title: "CCQ — ask this", text: '"If I had studied harder, I would have passed." Did I study hard? (No.) Did I pass? (No.) Can I change it? (No.)' };
  assert.ok(cardNarrative(ccq)[0][0].spoken);

  const form: Card = { id: "c", kind: "list", title: "The form", lines: ["IF + past perfect  →  would have + past participle", "If I had studied harder, I would have passed the exam.", "Both halves are in the past. Both are unreal."] };
  const modal: Card = { id: "d", kind: "list", title: "Which modal?", lines: ["would have — the expected result. If I'd left earlier, I would have caught the train.", "Ask her WHY she chose the modal, every time."] };
  for (const card of [form, modal]) assert.ok(cardNarrative(card).every((l) => l.every((s) => !s.spoken)), `${card.kind} was coloured`);
});

test("Mixed: ex — the sentences and their answers are untouched", () => {
  const lines = [
    "1. If I ___ (save) more money, I ___ (own) this house now. → had saved / would own",
    "4. If I ___ (be) more outgoing, I ___ (introduce) myself last night. → were / would have introduced",
    "7. If I ___ (not have) a meeting tomorrow, I ___ (go) out dancing last night. → didn't have / would have gone",
  ];
  const card: Card = { id: "e", kind: "list", title: "A — past → present (1–3)", lines };
  const out = cardNarrative(card);
  assert.ok(out.every((l) => l.every((s) => !s.spoken)));
  assert.deepEqual(out.map((l) => l.map((s) => s.text).join("")), lines);
});

test("the answer after → is marked as an answer, never as narrative", () => {
  const segs = splitNarrative("1. If I ___ (leave) earlier, I ___ (not miss) my flight. → had left / wouldn't have missed")!;
  const answer = segs.filter((s) => s.answer);
  assert.deepEqual(answer.map((s) => s.text), ["→ had left / wouldn't have missed"]);
  assert.ok(answer.every((s) => !s.spoken));
});

test("a CHANGE TO SLIDE cue is shown whole as a cue, in any card kind, never as narrative", () => {
  assert.deepEqual(splitNarrative("CHANGE TO SLIDE 2 — Third, practice"), [{ text: "CHANGE TO SLIDE 2 — Third, practice", spoken: false, cue: true }]);
  const phrase: Card = { id: "p", kind: "phrase", title: "Slide", text: "Change to slide 3" };
  assert.deepEqual(cardNarrative(phrase), [[{ text: "Change to slide 3", spoken: false, cue: true }]]);
  assert.ok(!splitNarrative('Say "change to slide 2" later')!.some((s) => s.cue), "only text that STARTS with the cue");
});
