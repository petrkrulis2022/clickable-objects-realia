import { validateExerciseSet, type ExerciseSet } from "@vennmeet/exercises";
import { checkDeck, DECK_LIMITS, DeckImportError, type Deck } from "@vennmeet/shared";

// Advanced: a lesson file the teacher already has. A Venn deck (it has "sections") goes through the shared deck
// validator, the same as the extension's import and the relay; an exercise set (it has "tabs") through
// @vennmeet/exercises' validator, the same as the relay and the player. Nothing unchecked reaches Review.

export type Imported =
  | { kind: "deck"; deck: Deck }
  | { kind: "set"; set: ExerciseSet }
  | { kind: "bad"; what: "deck" | "set"; problems: string[] }
  | { kind: "unknown" }
  | { kind: "notjson" };

export function classifyImport(text: string): Imported {
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^﻿/, ""));
  } catch {
    return { kind: "notjson" };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return { kind: "unknown" };
  const v = value as Record<string, unknown>;
  if ("tabs" in v) {
    const checked = validateExerciseSet(v);
    return checked.ok ? { kind: "set", set: checked.set } : { kind: "bad", what: "set", problems: checked.problems };
  }
  if ("sections" in v) {
    try {
      const deck = checkDeck(v, { limits: DECK_LIMITS });
      if (deck.visibility !== "private") return { kind: "bad", what: "deck", problems: ['"visibility" must be "private": lesson notes are the teacher\'s own'] };
      return { kind: "deck", deck };
    } catch (err) {
      if (err instanceof DeckImportError) return { kind: "bad", what: "deck", problems: [err.message] };
      throw err;
    }
  }
  return { kind: "unknown" };
}
