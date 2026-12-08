import type { Deck } from "@vennmeet/shared";

export const DECKS_KEY = "venn.decks";
export const SELECTED_DECK_KEY = "venn.selectedDeckId";

/**
 * Which deck the private layer shows: the one selected in the popup (or
 * imported last), if it exists and is a private deck; otherwise the demo.
 * Returns whether it came from storage, so changes (ticked checklists, the
 * debrief) are saved back to that deck rather than lost.
 */
export function chooseDeck(
  decks: Record<string, Deck> | undefined,
  selectedId: string | null | undefined,
  fallback: Deck,
): { deck: Deck; stored: boolean } {
  const selected = selectedId ? decks?.[selectedId] : undefined;
  if (selected && selected.visibility === "private") return { deck: structuredClone(selected), stored: true };
  return { deck: structuredClone(fallback), stored: false };
}
