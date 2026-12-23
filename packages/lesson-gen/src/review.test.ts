import { test } from "node:test";
import assert from "node:assert/strict";
import type { DragTab, ExerciseSet, GapItem } from "@vennmeet/exercises";
import { applyFix, lintExerciseSet, reviewExerciseSet, setForReview } from "./review.js";
import { BRIEF, SET, fakeLlm } from "./testing.js";

const dragIndex = SET.tabs.findIndex((t) => t.kind === "drag");
const withDrag = (f: (tab: DragTab) => void): ExerciseSet => {
  const s = structuredClone(SET);
  f(s.tabs[dragIndex] as DragTab);
  return s;
};

test("automatic checks: a bank word that is another item's answer, and the same sentence twice", () => {
  assert.deepEqual(lintExerciseSet(SET), [], "the example set is clean");
  const clash = withDrag((tab) => {
    tab.items[1].distractor = tab.items[0].answer;
    tab.extraWords = [...(tab.extraWords ?? []), tab.items[2].answer];
  });
  const found = lintExerciseSet(clash);
  assert.ok(found.some((p) => /distractor .* is the answer to item 0/.test(p)), found.join(" | "));
  assert.ok(found.some((p) => /extra word .* is the answer to item 2/.test(p)), found.join(" | "));
  const twice = structuredClone(SET);
  twice.tabs[1].items[1] = structuredClone(twice.tabs[0].items[0]) as GapItem;
  (twice.tabs[1].items[1] as GapItem).choice = 0;
  assert.ok(lintExerciseSet(twice).some((p) => /the same sentence as tab 0, item 0/.test(p)));
});

test("the reviewer sees every item numbered, with the answer in brackets", () => {
  const text = setForReview(SET);
  const first = SET.tabs[0].items[0] as GapItem;
  assert.match(text, /TAB 0 · kind "choose"/);
  assert.ok(text.includes(`item 0: ${first.before} [${first.answer}]`));
  assert.match(text, /word bank = every answer and distractor below/);
});

test("fixes are applied one by one; a fix that breaks the set or points nowhere is skipped, with the reason", async () => {
  const fixes = {
    fixes: [
      { tab: 0, item: 0, field: "after", value: "yesterday evening.", why: "Without a time word, two tenses fit." },
      { tab: 0, item: 1, field: "answer", value: "", why: "empty" },
      { tab: 9, item: 0, field: "after", value: "x", why: "no such tab" },
      { tab: 0, item: 2, field: "prompt", value: "x", why: "wrong field for this tab" },
      { tab: dragIndex, field: "extraWords", value: ["walkd", "goed"], why: "New wrong words." },
    ],
  };
  const { llm, requests } = fakeLlm([JSON.stringify(fixes)]);
  const r = await reviewExerciseSet(llm, BRIEF, SET);
  assert.equal(r.error, undefined);
  assert.equal((r.set.tabs[0].items[0] as GapItem).after, "yesterday evening.");
  assert.deepEqual((r.set.tabs[dragIndex] as DragTab).extraWords, ["walkd", "goed"]);
  assert.equal(r.applied.length, 2);
  assert.equal(r.skipped.length, 3);
  assert.ok(r.skipped.some((s) => /there is no tab 9/.test(s.reason)));
  assert.ok(r.skipped.some((s) => /can't be changed in a choose tab/.test(s.reason)));
  assert.equal(SET.tabs[0].items[0] !== r.set.tabs[0].items[0], true, "the original set isn't changed");
  assert.match(requests[0].system!, /second, independent checker/);
  assert.match(requests[0].system!, /in Czech/, "the reasons come in the notes language");
  assert.match(requests[0].messages[0].text, /TAB 4 · kind "translate"/);
});

test("the automatic checks' findings go to the reviewer, and what is left after the fixes is reported", async () => {
  const clash = withDrag((tab) => { tab.extraWords = [tab.items[0].answer]; });
  const { llm, requests } = fakeLlm(['{ "fixes": [] }']);
  const r = await reviewExerciseSet(llm, BRIEF, clash);
  assert.match(requests[0].messages[0].text, /automatic checks already found/);
  assert.equal(r.applied.length, 0);
  assert.equal(r.remaining.length, 1);
});

test("when the second check can't run, the set stays as it was and the teacher is told; it never blocks the lesson", async () => {
  const failing = { async chat() { throw new Error("Couldn't reach the AI."); } };
  const a = await reviewExerciseSet(failing, BRIEF, SET);
  assert.equal(a.set, SET);
  assert.match(a.error!, /Couldn't reach/);
  const refused = await reviewExerciseSet(fakeLlm([{ text: "", stopped: "refusal" }]).llm, BRIEF, SET);
  assert.match(refused.error!, /declined/);
  const garbage = await reviewExerciseSet(fakeLlm(["I think it's all fine!"]).llm, BRIEF, SET);
  assert.ok(garbage.error);
  assert.equal(garbage.set, SET);
});

test("applyFix: accept lists and choices are checked for their type", () => {
  const t4 = SET.tabs.findIndex((t) => t.kind === "translate");
  const ok = applyFix(SET, { tab: t4, item: 0, field: "accept", value: ["One more way."], why: "" });
  assert.notEqual(typeof ok, "string");
  assert.equal(typeof applyFix(SET, { tab: t4, item: 0, field: "accept", value: "not a list", why: "" }), "string");
  assert.equal(typeof applyFix(SET, { tab: 0, item: 0, field: "choice", value: "1", why: "" }), "string");
  assert.equal(typeof applyFix(SET, { tab: dragIndex, item: 0, field: "choice", value: 1, why: "" }), "string", "a drag tab has no choices");
});

test("read and correct tabs: shown to the reviewer with the right option marked; their fixes are applied by kind", () => {
  const s = structuredClone(SET);
  s.tabs.push(
    { kind: "read", title: "Read", text: "Para one.\n\nPara two.", items: [{ question: "Who?", options: ["a", "b", "c", "d"], answer: 1 }] },
    { kind: "correct", title: "Correct", items: [{ prompt: "He go home.", answer: "He goes home." }] },
  );
  const text = setForReview(s);
  assert.match(text, /option 1 \(RIGHT\): b/);
  assert.match(text, /text:\n    Para one\./);
  const r = applyFix(s, { tab: 5, item: 0, field: "answer", value: 2, why: "" });
  assert.notEqual(typeof r, "string");
  assert.equal(typeof r !== "string" && (r.tabs[5] as { items: { answer: number }[] }).items[0].answer, 2);
  assert.equal(typeof applyFix(s, { tab: 5, item: 0, field: "answer", value: "c", why: "" }), "string");
  assert.notEqual(typeof applyFix(s, { tab: 5, field: "text", value: "New text.", why: "" }), "string");
  assert.notEqual(typeof applyFix(s, { tab: 6, item: 0, field: "prompt", value: "He go to home.", why: "" }), "string");
  assert.equal(typeof applyFix(s, { tab: 6, item: 0, field: "hint", value: "x", why: "" }), "string");
});
