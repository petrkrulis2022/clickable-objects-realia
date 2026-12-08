import type { Card } from "@vennmeet/shared";

// Narrative: the words the teacher says out loud, shown so she can find
// the line to read at a glance. No new card kind and no schema change —
// it's read off the deck she already has:
//   - anything inside double quotes ("…" or “…”) in a card's text,
//     list lines or checklist items, quotes kept;
//   - the whole text of every phrase card (that kind holds one line to say).
// Not narrative: titles, and anything after a → arrow (answer keys).
// A slide cue — any text that starts "CHANGE TO SLIDE" — is shown whole in
// red, so she never misses the moment to switch the Meet background.
// A card with an unbalanced quote is shown entirely plain, so one stray
// mark can't colour the rest of a tab.

export interface Segment {
  text: string;
  spoken: boolean;
  /** The answer key after a → arrow: shown in its own colour so it's found at a glance. Never narrative. */
  answer?: boolean;
  /** A "CHANGE TO SLIDE n" cue: shown whole, in red. Never narrative. */
  cue?: boolean;
}

const CUE_RE = /^\s*change to slide\b/i;

const OPENERS = new Set(['"', "“"]);
const CLOSERS = new Set(['"', "”"]);

/** Splits one string into spoken and plain parts, or returns null if its quotes don't balance. */
export function splitNarrative(text: string): Segment[] | null {
  if (CUE_RE.test(text)) return [{ text, spoken: false, cue: true }];
  const arrow = text.indexOf("→");
  const head = arrow >= 0 ? text.slice(0, arrow) : text;
  const tail = arrow >= 0 ? text.slice(arrow) : "";

  const segments: Segment[] = [];
  let start = 0;
  let openAt = -1;
  for (let i = 0; i < head.length; i++) {
    const ch = head[i];
    if (openAt < 0) {
      if (ch === "”") return null; // a closing curly quote with nothing open
      if (OPENERS.has(ch)) {
        if (i > start) segments.push({ text: head.slice(start, i), spoken: false });
        openAt = i;
      }
    } else if (CLOSERS.has(ch)) {
      segments.push({ text: head.slice(openAt, i + 1), spoken: true });
      start = i + 1;
      openAt = -1;
    } else if (ch === "“") {
      return null; // a second opening quote before the first closed
    }
  }
  if (openAt >= 0) return null;
  if (start < head.length) segments.push({ text: head.slice(start), spoken: false });
  if (tail) segments.push({ text: tail, spoken: false, answer: true });
  return segments;
}

/** A card with unbalanced quotes: no narrative colour, but its answers (after →) still stand out. */
const plain = (text: string): Segment[] => {
  const arrow = text.indexOf("→");
  return arrow < 0
    ? [{ text, spoken: false }]
    : [{ text: text.slice(0, arrow), spoken: false }, { text: text.slice(arrow), spoken: false, answer: true }];
};

/**
 * The segments for each piece of text a card shows, in order: a phrase's
 * text; a note's text; each list line; each checklist item. If any of them
 * has unbalanced quotes, every piece of the card comes back plain.
 */
export function cardNarrative(card: Card): Segment[][] {
  switch (card.kind) {
    case "phrase":
      return [CUE_RE.test(card.text) ? [{ text: card.text, spoken: false, cue: true }] : [{ text: card.text, spoken: true }]];
    case "note":
    case "list":
    case "checklist": {
      const texts = card.kind === "note" ? [card.text] : card.kind === "list" ? card.lines : card.items.map((i) => i.text);
      const split = texts.map(splitNarrative);
      if (split.some((s) => s === null)) return texts.map(plain);
      return split as Segment[][];
    }
    default:
      return [];
  }
}
