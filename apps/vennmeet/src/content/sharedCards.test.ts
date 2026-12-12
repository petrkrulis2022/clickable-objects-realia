import { test } from "node:test";
import assert from "node:assert/strict";
import type { Deck } from "@vennmeet/shared";
import { cardFromText, freeSlot, openingCards, sharedPartner } from "./sharedCards";
import { createDecksFromTemplate } from "../options/decks";
import { TEMPLATES } from "../templates";

const NOW = new Date("2026-12-12T15:00:00.000Z");

test("a typed decision or action carries the text and who added it", () => {
  assert.deepEqual(cardFromText("decision", "  Start phase two in March ", "Claire", "d1", NOW), {
    id: "d1", kind: "decision", text: "Start phase two in March", agreedBy: "Claire", at: NOW.toISOString(),
  });
  assert.deepEqual(cardFromText("action", "Send the revised quote", "Mark", "a1"), { id: "a1", kind: "action", text: "Send the revised quote", owner: "Mark" });
  assert.deepEqual(cardFromText("note", "Budget approved", "Mark", "n1"), { id: "n1", kind: "note", title: "Note", text: "Budget approved" });
  assert.deepEqual(cardFromText("list", "Open questions", "Mark", "l1"), { id: "l1", kind: "list", title: "Open questions", lines: [] });
  assert.deepEqual(cardFromText("number", "$8k", "Mark", "x1"), { id: "x1", kind: "number", title: "Number", value: "$8k" });
});

test("nothing typed keeps the placeholder wording", () => {
  assert.equal((cardFromText("decision", "  ", "Claire", "d") as { text: string }).text, "New decision");
  assert.equal((cardFromText("action", "", "Claire", "a") as { text: string }).text, "New action");
  assert.equal((cardFromText("phrase", "", "Claire", "p") as { text: string }).text, "New phrase");
});

test("new cards take free places instead of landing on each other", () => {
  const placed: { pos: { x: number; y: number } }[] = [];
  for (let i = 0; i < 6; i++) placed.push({ pos: freeSlot(placed) });
  const keys = placed.map((p) => `${p.pos.x},${p.pos.y}`);
  assert.equal(new Set(keys).size, 6, "six different places");
  assert.deepEqual(placed[0].pos, { x: 0.02, y: 0.04 });
  // A card moved away frees its place.
  placed[1].pos = { x: 0.5, y: 0.9 };
  assert.deepEqual(freeSlot(placed), { x: 0.34, y: 0.04 });
  // All full: a step away from the corner, still on the stage.
  const full = [...placed.slice(0, 1), { pos: { x: 0.34, y: 0.04 } }, ...placed.slice(2)];
  const extra = freeSlot([...full, { pos: { x: 0.5, y: 0.9 } }]);
  assert.ok(extra.x < 1 && extra.y < 1);
  // Three cards across: each starts after the one before it ends (200px cards on the 680px dock).
  const row: { pos: { x: number; y: number } }[] = [];
  for (let i = 0; i < 3; i++) row.push({ pos: freeSlot(row) });
  const lefts = row.map((p) => p.pos.x * 680);
  assert.ok(lefts[1] - lefts[0] >= 200 && lefts[2] - lefts[1] >= 200 && lefts[2] + 200 <= 680 - 12);
});

test("a card without a place counts as being in the top corner", () => {
  assert.deepEqual(freeSlot([{}]), { x: 0.34, y: 0.04 });
});

test("the Client meeting template's agenda opens the room; its empty sections add nothing", () => {
  const template = TEMPLATES.find((t) => t.id === "client-meeting")!;
  const made = createDecksFromTemplate(template);
  const decks = Object.fromEntries(made.map((d) => [d.id, d]));
  const mine = made.find((d) => d.visibility === "private")!;
  const partner = sharedPartner(decks, mine);
  assert.equal(partner?.visibility, "shared");
  const cards = openingCards(partner);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].kind, "list");
  assert.deepEqual((cards[0] as { lines: string[] }).lines, ["Review progress", "Scope for next phase", "Timeline"]);
  assert.deepEqual(cards[0].pos, { x: 0.02, y: 0.04 });
});

test("a private-only deck, or decks made at another time, bring nothing to the room", () => {
  const sales = createDecksFromTemplate(TEMPLATES.find((t) => t.id === "sales-call")!);
  assert.equal(sharedPartner(Object.fromEntries(sales.map((d) => [d.id, d])), sales[0]), undefined);
  const a = createDecksFromTemplate(TEMPLATES.find((t) => t.id === "client-meeting")!);
  const other: Deck = { ...a.find((d) => d.visibility === "shared")!, id: "other", createdAt: "2020-01-01T00:00:00.000Z" };
  const mine = a.find((d) => d.visibility === "private")!;
  assert.equal(sharedPartner({ [mine.id]: mine, other }, mine), undefined);
  assert.deepEqual(openingCards(undefined), []);
});
