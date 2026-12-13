import { test } from "node:test";
import assert from "node:assert/strict";
import { checkDeck, DECK_LIMITS, DeckImportError, parseDeckJson } from "./deck.js";

const LESSON = {
  name: "Past continuous",
  template: "studio-lesson",
  sections: [
    { title: "Plan", cards: [{ kind: "checklist", title: "Steps", items: ["Warm-up · 5 min", { text: "Tick · 10 min", done: false }] }] },
    { title: "Warm-up", cards: [{ kind: "note", title: "Say", text: 'Ask: "What were you doing at eight last night?"' }, { kind: "list", title: "Key", lines: ["1. → was watching"] }] },
  ],
};

function refused(value: unknown, pattern: RegExp, opts = {}) {
  assert.throws(() => checkDeck(value, opts), (err: unknown) => err instanceof DeckImportError && pattern.test(err.message), String(pattern));
}

test("a deck comes back clean: fresh ids, defaults filled in, unknown fields left out", () => {
  let n = 0;
  const deck = checkDeck({ ...LESSON, extra: "x", studioLessonId: "keep-out" }, { newId: () => `id${++n}`, now: () => new Date("2026-12-13T10:00:00Z") });
  assert.equal(deck.visibility, "private");
  assert.equal(deck.template, "studio-lesson");
  assert.equal(deck.createdAt, "2026-12-13T10:00:00.000Z");
  assert.ok(!("extra" in deck) && !("studioLessonId" in deck));
  assert.deepEqual(deck.sections[0].cards[0], { id: "id2", kind: "checklist", title: "Steps", items: [{ text: "Warm-up · 5 min", done: false }, { text: "Tick · 10 min", done: false }] });
  assert.equal(new Set([deck.id, ...deck.sections.map((s) => s.id)]).size, 3);
});

test("without limits it is the editor's import exactly; with limits, size is capped", () => {
  const long = { name: "x".repeat(300), sections: [{ title: "A", cards: [{ kind: "note", title: "t", text: "y".repeat(5000) }] }] };
  assert.equal(checkDeck(long).name.length, 300);
  refused(long, /"name" is too long \(at most 200/, { limits: DECK_LIMITS });
  refused({ ...long, name: "ok" }, /card 1 text is too long \(at most 4000/, { limits: DECK_LIMITS });
  refused({ name: "x", sections: Array.from({ length: 41 }, () => ({ title: "s", cards: [] })) }, /too many sections \(at most 40\)/, { limits: DECK_LIMITS });
  refused({ name: "x", sections: [{ title: "s", cards: Array.from({ length: 41 }, () => ({ kind: "phrase", text: "p" })) }] }, /too many cards \(at most 40\)/, { limits: DECK_LIMITS });
  refused({ name: "x", sections: [{ title: "s", cards: [{ kind: "list", title: "l", lines: Array.from({ length: 101 }, () => "l") }] }] }, /too many entries \(at most 100\)/, { limits: DECK_LIMITS });
  const many = { name: "x", sections: Array.from({ length: 40 }, () => ({ title: "s", cards: Array.from({ length: 2 }, () => ({ kind: "note", title: "t", text: "z".repeat(3000) })) })) };
  refused(many, /too much text \(at most 200000/, { limits: DECK_LIMITS });
  refused({ ...LESSON, debrief: { surprised: 1 } }, /debrief's surprised must be text/, { limits: DECK_LIMITS });
  assert.ok(checkDeck(LESSON, { limits: DECK_LIMITS }).sections.length === 2);
});

test("what's wrong is said plainly", () => {
  refused(null, /one deck object/);
  refused({ sections: [] }, /needs a "name"/);
  refused({ name: "x", sections: [{ title: "A", cards: [{ kind: "decision", text: "y" }] }] }, /card 1 has kind "decision" — use one of: phrase, list/);
  refused({ name: "x", visibility: "public", sections: [{ title: "A", cards: [] }] }, /"visibility" must be/);
  assert.throws(() => parseDeckJson("{"), /isn't valid JSON/);
});
