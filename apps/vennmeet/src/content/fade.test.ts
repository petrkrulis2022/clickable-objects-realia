import { test } from "node:test";
import assert from "node:assert/strict";
import type { Deck } from "@vennmeet/shared";
import { fadeDeck, fadeLevelForRound, isPracticeDeck, shortenLine } from "./fade";

const deck: Deck = {
  id: "d",
  name: "My stories",
  template: "interview-stories",
  visibility: "private",
  sections: [
    {
      id: "s",
      title: "Stories",
      cards: [
        { id: "c1", kind: "list", title: "The missed deadline", lines: ["Situation: a major client threatened to leave over a late release", "Result: they renewed for two more years"] },
        { id: "c2", kind: "note", title: "Why this job", text: "I want to build things people use every day." },
      ],
    },
  ],
  createdAt: "",
  updatedAt: "",
};

test("the schedule is fixed by round, and stays off once it is off", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 9].map(fadeLevelForRound), ["notes", "short-notes", "outlines", "titles", "titles", "titles"]);
});

test("round 1 shows the notes in full, untouched", () => {
  assert.equal(fadeDeck(deck, 1), deck);
});

test("round 2 keeps a few words of each line, and its label", () => {
  const card = fadeDeck(deck, 2).sections[0].cards[0];
  assert.equal(card.kind, "list");
  if (card.kind !== "list") return;
  assert.equal(card.lines[0], "Situation: a major client threatened…");
  assert.equal(shortenLine("Result: renewed"), "Result: renewed");
});

test("round 3 leaves only the outline: titles and the line labels", () => {
  const [list, note] = fadeDeck(deck, 3).sections[0].cards;
  assert.deepEqual(list.kind === "list" && list.lines, ["Situation:", "Result:"]);
  assert.equal(note.kind === "note" && note.text, "");
  assert.equal(list.kind === "list" && list.title, "The missed deadline");
});

test("round 4 and later: only the card titles", () => {
  const [list, note] = fadeDeck(deck, 4).sections[0].cards;
  assert.deepEqual(list.kind === "list" && list.lines, []);
  assert.equal(note.kind === "note" && note.text, "");
});

test("the deck itself is never changed, and only interview decks fade", () => {
  fadeDeck(deck, 4);
  assert.equal(deck.sections[0].cards[0].kind === "list" && deck.sections[0].cards[0].lines.length, 2);
  assert.equal(isPracticeDeck(deck), true);
  assert.equal(isPracticeDeck({ ...deck, template: "client-meeting" }), false);
});
