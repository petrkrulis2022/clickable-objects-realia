import type { Card, CardKind, Deck, Pos, SharedCard } from "@vennmeet/shared";

// The cards on a meeting's shared layer: what a typed line becomes, where a new card lands, and which of your
// notes go onto the layer when you open a room. Pure functions; sharedLayerView and the content script use them.

/** The kinds offered when adding a card to the shared layer, the meeting ones first. */
export const SHARED_ADD_KINDS: CardKind[] = ["decision", "action", "note", "list", "checklist", "phrase", "number", "goal"];

/** A new card of this kind carrying the typed text. Empty text keeps the old placeholder wording. */
export function cardFromText(kind: CardKind, typed: string, myName: string, id: string, now: Date = new Date()): Card {
  const t = typed.trim();
  switch (kind) {
    case "phrase":
      return { id, kind, text: t || "New phrase" };
    case "list":
      return { id, kind, title: t || "List", lines: [] };
    case "checklist":
      return { id, kind, title: t || "Checklist", items: [] };
    case "number":
      return { id, kind, title: "Number", value: t };
    case "note":
      return { id, kind, title: "Note", text: t || "New note" };
    case "goal":
      return { id, kind, title: "Goal", want: t };
    case "decision":
      return { id, kind, text: t || "New decision", agreedBy: myName, at: now.toISOString() };
    case "action":
      return { id, kind, text: t || "New action", owner: myName };
  }
}

// Places on the stage, as fractions of its width and height: three across, then a second row. A card is
// at most 200px on the 680px dock (sharedLayerView), so three fit side by side with a gap.
const SLOTS: Pos[] = [
  { x: 0.02, y: 0.04 }, { x: 0.34, y: 0.04 }, { x: 0.66, y: 0.04 },
  { x: 0.02, y: 0.52 }, { x: 0.34, y: 0.52 }, { x: 0.66, y: 0.52 },
];
const NEAR = 0.12;

/** The first free place for a new card; when every place is taken, a small step down and right from the last. */
export function freeSlot(cards: Pick<SharedCard, "pos">[]): Pos {
  const taken = cards.map((c) => c.pos ?? { x: 0.05, y: 0.05 });
  const free = SLOTS.find((s) => !taken.some((p) => Math.abs(p.x - s.x) < NEAR && Math.abs(p.y - s.y) < NEAR));
  if (free) return free;
  const step = (taken.length - SLOTS.length) % 6;
  return { x: 0.06 + step * 0.04, y: 0.1 + step * 0.06 };
}

/**
 * The shared half of a two-layer template. A template like Client meeting makes two decks at once, one per
 * layer, with the same template and the same creation time; the private one is the deck you pick.
 */
export function sharedPartner(decks: Record<string, Deck>, mine: Deck | undefined): Deck | undefined {
  if (!mine || mine.visibility !== "private") return undefined;
  return Object.values(decks).find((d) => d.visibility === "shared" && d.template === mine.template && d.createdAt === mine.createdAt);
}

/** The cards that open a room: every card in the shared deck's sections, each in its own place. */
export function openingCards(shared: Deck | undefined): SharedCard[] {
  if (!shared) return [];
  const placed: SharedCard[] = [];
  for (const s of shared.sections) for (const c of s.cards) placed.push({ ...c, pos: freeSlot(placed) });
  return placed;
}
