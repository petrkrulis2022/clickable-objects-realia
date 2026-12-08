import { test } from "node:test";
import assert from "node:assert/strict";
import type { Deck } from "@vennmeet/shared";
import { chooseDeck } from "./deckSource";

const deck = (id: string, visibility: "private" | "shared" = "private"): Deck => ({
  id,
  name: id,
  template: "imported",
  visibility,
  sections: [{ id: "s", title: "Tab", cards: [{ id: "c", kind: "note", title: "t", text: "x" }] }],
  createdAt: "",
  updatedAt: "",
});
const demo = deck("demo");

test("the layer shows the deck selected in the popup", () => {
  const out = chooseDeck({ a: deck("a"), b: deck("b") }, "b", demo);
  assert.equal(out.deck.id, "b");
  assert.equal(out.stored, true);
});

test("with nothing selected, or a selected deck that's gone, it shows the demo", () => {
  assert.equal(chooseDeck({ a: deck("a") }, null, demo).deck.id, "demo");
  assert.equal(chooseDeck({ a: deck("a") }, "deleted", demo).deck.id, "demo");
  assert.equal(chooseDeck(undefined, "a", demo).stored, false);
});

test("a shared-layer deck is never shown on the private layer", () => {
  assert.equal(chooseDeck({ s: deck("s", "shared") }, "s", demo).deck.id, "demo");
});

test("the layer gets its own copy, so ticking a box can't change the stored deck until it's saved", () => {
  const stored = { a: deck("a") };
  const out = chooseDeck(stored, "a", demo);
  (out.deck.sections[0].cards[0] as { text: string }).text = "changed";
  assert.equal((stored.a.sections[0].cards[0] as { text: string }).text, "x");
});
