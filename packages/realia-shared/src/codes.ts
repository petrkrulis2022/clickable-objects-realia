// Room codes a person reads aloud or types: six characters, no 0/O or 1/I to confuse.
// A lesson room's code starts with L; a VennMeet shared layer's never does. So the code alone says which kind
// of room it is, and someone joining with it is never asked anything.

export const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const LESSON_CODE_PREFIX = "L";
/** A lesson room's code: L and five more characters. */
export const LESSON_CODE_RE = /^L[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}$/;

function randomChars(n: number, alphabet: string): string {
  const bytes = new Uint8Array(n);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

export function newLessonCode(): string {
  return LESSON_CODE_PREFIX + randomChars(5, CODE_ALPHABET);
}

/** A secret that only the room's creator holds. */
export function newHostKey(): string {
  return randomChars(24, CODE_ALPHABET + "abcdefghijkmnpqrstuvwxyz");
}

/** What someone typed, as a code: trimmed, upper case, spaces and dashes dropped. */
export function normalizeCode(input: string): string {
  return input.trim().toUpperCase().replace(/[\s-]+/g, "");
}

export function isLessonCode(code: string): boolean {
  return LESSON_CODE_RE.test(code);
}
