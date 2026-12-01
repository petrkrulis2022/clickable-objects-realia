import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadValidPack, validatePack, FLAG_CHECK, FLAG_NOT_IN_PDF } from "@realia/shared";
import {
  addPastedStages,
  addSlideStage,
  addTalkStage,
  confirmFlag,
  deleteStage,
  duplicateStage,
  markAnswer,
  markSay,
  moveStage,
  moveStageAfter,
  tidyNotes,
  unmark,
  type MarkResult,
} from "./lessonEdit";
import { compilePaste, parsePaste } from "./pasteDoor";

const PACKS = join(import.meta.dirname, "..", "..", "..", "realia-relay", "packs");
const lesson = () => loadValidPack(JSON.parse(readFileSync(join(PACKS, "conditionals-1-dec.json"), "utf8")));
const text = (r: MarkResult) => {
  assert.ok(r.ok, r.ok ? "" : r.reason);
  return r.edit.text;
};
const refused = (r: MarkResult, why: RegExp) => {
  assert.ok(!r.ok, "should have been refused");
  assert.match(r.reason, why);
};

// --- Mark buttons. ---

test("Say wraps the selection in quotes, keeping spaces outside them", () => {
  const t = "Ask her: Did you pass? Then wait.";
  const s = t.indexOf("Did");
  assert.equal(text(markSay(t, s - 1, t.indexOf("?") + 2)), 'Ask her: "Did you pass?" Then wait.');
});

test("Say refuses: nothing selected, a selection holding a quote, two lines, the answer", () => {
  refused(markSay("abc", 1, 1), /Select/);
  const q = 'He said "hi" and left';
  refused(markSay(q, 0, q.length), /already holds a quote/);
  refused(markSay("one\ntwo", 0, 7), /one line/);
  const a = "1. If I ___ → had left";
  refused(markSay(a, a.indexOf("had"), a.length), /answer/);
});

test("Answer puts → before a selection that runs to the end of its line, and only then", () => {
  const t = "1. If I ___ (leave) earlier had left\nnext line";
  const s = t.indexOf("had left");
  assert.equal(text(markAnswer(t, s, s + "had left".length)), "1. If I ___ (leave) earlier → had left\nnext line");
  refused(markAnswer(t, t.indexOf("(leave)"), t.indexOf("(leave)") + 7), /end of its line/);
  refused(markAnswer("x → y z", 6, 7), /already has an answer/);
  refused(markAnswer("abc", 1, 1), /Select/);
});

test("Unmark removes the quote around the cursor, or the → when the cursor is in the answer", () => {
  const q = 'Ask: "Did I pass?" (No.)';
  assert.equal(text(unmark(q, q.indexOf("pass"))), "Ask: Did I pass? (No.)");
  const a = "1. If I ___ → had left";
  assert.equal(text(unmark(a, a.indexOf("left"))), "1. If I ___ had left");
  refused(unmark("plain line", 3), /cursor inside/);
});

test("Confirm removes a ⚑ marker from the cursor's line, and refuses a line without one", () => {
  const t = `1. → had left ${FLAG_CHECK}\n"Invented." ${FLAG_NOT_IN_PDF}`;
  assert.equal(text(confirmFlag(t, 2)), `1. → had left\n"Invented." ${FLAG_NOT_IN_PDF}`);
  assert.equal(text(confirmFlag(t, t.length - 1)), `1. → had left ${FLAG_CHECK}\n"Invented."`);
  refused(confirmFlag("nothing here", 1), /no ⚑/);
});

// --- Stages. ---

test("stages move, move after, duplicate and delete — and the lesson stays valid", () => {
  const pack = lesson();
  const ids = pack.items.map((i) => i.id);
  assert.deepEqual(moveStage(pack, 0, 2).items.map((i) => i.id).slice(0, 3), [ids[1], ids[2], ids[0]]);
  assert.deepEqual(moveStageAfter(pack, 3, 0).items.map((i) => i.id).slice(0, 3), [ids[0], ids[3], ids[1]]);
  assert.deepEqual(moveStageAfter(pack, 0, 2).items.map((i) => i.id).slice(0, 3), [ids[1], ids[2], ids[0]]);
  const dup = duplicateStage(pack, 1);
  assert.equal(dup.items.length, pack.items.length + 1);
  assert.equal(dup.items[2].id, `${ids[1]}-copy`);
  assert.deepEqual(dup.items[2].slide, pack.items[1].slide);
  assert.equal(deleteStage(pack, 0).items[0].id, ids[1]);
  for (const p of [moveStage(pack, 0, 5), dup, deleteStage(pack, 0)]) assert.deepEqual(validatePack(p), []);
});

test("added stages: a talk stage, a slide, and gap stages from the paste door, renamed so nothing clashes", () => {
  let pack = addSlideStage(addTalkStage(lesson(), 0), 1);
  assert.equal(pack.items[1].kind, "talk");
  assert.equal(pack.items[2].kind, "slide");
  const parsed = parsePaste("1. You [mustn't] smoke here.\n---\nmustn't | don't have to | can | will");
  assert.ok(parsed.ok);
  const compiled = compilePaste(parsed.draft, { packId: "x", translationLang: "cs" });
  assert.ok(compiled.ok);
  pack = addPastedStages(pack, 2, compiled.pack);
  pack = addPastedStages(pack, 3, compiled.pack); // twice: the second gets its own ids
  assert.equal(pack.items[3].kind, "gap");
  assert.notEqual(pack.items[3].id, pack.items[4].id);
  assert.deepEqual(validatePack(pack, { allowFlags: true }).filter((p) => !/talk.*empty|notes card/.test(p)), []);
});

test("editing leftovers are tidied: trailing empty lines and empty cards are not content", () => {
  assert.deepEqual(tidyNotes([{ title: " Say ", lines: ["a", "", ""] }, { title: "", lines: [""] }]), [{ title: "Say", lines: ["a"] }]);
});
