// Build-time switches. Vite replaces __LOCAL_SERVICES__ (vite.config.ts); under the test runner it is not
// defined at all, which counts as off.
declare const __LOCAL_SERVICES__: boolean | undefined;

/**
 * True only in a local development build (VENNMEET_LOCAL_SERVICES=1 npm run build): the features that need the
 * lesson service running on this computer (localhost:8790) — drafting lessons and decks from materials with AI,
 * voice notes, word recordings. The store build leaves them out: a button that fails for every store user is
 * worse than no button.
 */
export const LOCAL_SERVICES: boolean = typeof __LOCAL_SERVICES__ !== "undefined" && __LOCAL_SERVICES__ === true;
