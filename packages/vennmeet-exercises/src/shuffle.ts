import type { ExerciseSet, ExerciseTab } from "./types.js";

// A shuffle that comes out the same every time for the same seed: the word bank is in the same order for the
// student at home as on the teacher's sheet, and on every reload.

/** A string or number -> a 32-bit seed (FNV-1a). */
export function seedFrom(value: string | number): number {
  const s = String(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Numbers in [0, 1) from a seed (mulberry32): small, fast, and the same everywhere. */
export function seededRandom(seed: string | number): () => number {
  let a = seedFrom(seed);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A shuffled copy (Fisher-Yates); the input is left as it is. */
export function seededShuffle<T>(items: readonly T[], seed: string | number): T[] {
  const out = items.slice();
  const rand = seededRandom(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * The word bank of a tab, shuffled with a seed from the set and the tab's place in it:
 * - `choose`: every answer (shown, not dragged: they leave the bank as the gaps fill);
 * - `choose-drag` and `drag`: every answer, each item's distractor, and the tab's extra words;
 * - `say`, `translate`, `correct` and `read`: none.
 */
export function wordBank(set: Pick<ExerciseSet, "id" | "title">, tab: ExerciseTab, tabIndex: number): string[] {
  if (tab.kind !== "choose" && tab.kind !== "choose-drag" && tab.kind !== "drag") return [];
  const words = tab.items.map((i) => i.answer);
  if (tab.kind === "choose-drag" || tab.kind === "drag") {
    for (const i of tab.items) if (i.distractor) words.push(i.distractor);
    words.push(...(tab.extraWords ?? []));
  }
  return seededShuffle(words, `${set.id ?? set.title}#${tabIndex}`);
}
