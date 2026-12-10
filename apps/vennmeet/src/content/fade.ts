import type { Card, Deck } from "@vennmeet/shared";

// Interview practice on your own ("just my notes"): your stories sit under the webcam and show less each round,
// until you don't need them. The schedule is ScreenView's (apps/screenview/src/practiceUi/fade.ts), fixed by round
// number, never a setting:
//   round 1  your notes, in full
//   round 2  a few words of each line
//   round 3  the outline only: card titles, and each line's label ("Situation:"), nothing after it
//   round 4+ nothing but the card titles
// Everything stays on this machine: the deck is in the browser's storage, and nothing here talks to a server.

export type FadeLevel = "notes" | "short-notes" | "outlines" | "titles";

export function fadeLevelForRound(round: number): FadeLevel {
  if (round <= 1) return "notes";
  if (round === 2) return "short-notes";
  if (round === 3) return "outlines";
  return "titles";
}

const SHORT_NOTE_WORDS = 4;

/** The first few words, with an ellipsis if anything was cut. A "Label:" prefix is kept and doesn't count. */
export function shortenLine(line: string): string {
  const m = line.match(/^(\s*[^:]{1,24}:\s*)(.*)$/);
  const label = m ? m[1] : "";
  const words = (m ? m[2] : line).trim().split(/\s+/).filter(Boolean);
  if (words.length <= SHORT_NOTE_WORDS) return label + words.join(" ");
  return label + words.slice(0, SHORT_NOTE_WORDS).join(" ") + "…";
}

/** Only a line's "Label:", if it has one. */
function outlineLine(line: string): string {
  const m = line.match(/^(\s*[^:]{1,24}:)/);
  return m ? m[1].trim() : "";
}

function fadeText(text: string, level: FadeLevel): string {
  if (level === "notes") return text;
  if (level === "short-notes") return text.split("\n").map(shortenLine).join("\n");
  if (level === "outlines") return text.split("\n").map(outlineLine).filter(Boolean).join("\n");
  return "";
}

function fadeCard(card: Card, level: FadeLevel): Card {
  if (level === "notes") return card;
  switch (card.kind) {
    case "phrase":
    case "note":
      return { ...card, text: fadeText(card.text, level) };
    case "list":
      return { ...card, lines: level === "titles" ? [] : card.lines.map((l) => fadeText(l, level)).filter((l) => l !== "") };
    case "checklist":
      // Items keep their places (ticking one refers to it by position), only their text fades.
      return { ...card, items: level === "titles" ? [] : card.items.map((i) => ({ ...i, text: fadeText(i.text, level) })) };
    case "goal":
      return { ...card, want: fadeText(card.want, level), walkAway: card.walkAway ? fadeText(card.walkAway, level) : card.walkAway };
    default:
      return card;
  }
}

/** The deck as it should look in this practice round. The deck itself is not changed. */
export function fadeDeck(deck: Deck, round: number): Deck {
  const level = fadeLevelForRound(round);
  if (level === "notes") return deck;
  return { ...deck, sections: deck.sections.map((s) => ({ ...s, cards: s.cards.map((c) => fadeCard(c, level)) })) };
}

/** Decks made from the interview template fade; every other deck always shows in full. */
export function isPracticeDeck(deck: Deck): boolean {
  return deck.template === "interview-stories";
}

export const FADE_ROUND_KEY = "vennmeet.fadeRound"; // { [deckId]: round }
