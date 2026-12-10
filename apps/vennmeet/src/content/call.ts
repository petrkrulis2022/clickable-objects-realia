import { CODE_ALPHABET, isLessonCode, normalizeCode } from "@realia/shared";

// One call, one room at most. Roles come from the room, never from the person: whoever creates the room is the
// host, whoever joins with the code is the guest, and nobody is asked which they are.
//
// The code alone says what kind of room it is (a lesson room's code starts with L), so a guest who types a code
// is never asked anything either.

export type CallKind = "lesson" | "meeting" | "interview";

export interface CallRecord {
  /** What the host chose. A guest knows only whether it is a lesson ("lesson") or a shared layer ("meeting"). */
  kind: CallKind;
  code: string;
  role: "host" | "guest";
  /** The host of a lesson room: the key that gives the teacher's seat back after a reload. Never leaves this browser except to the relay. */
  hostKey?: string;
  at: number;
}

/** Calls this browser is in, by Meet address, so a reload of the call rejoins its room. */
export const CALLS_KEY = "vennmeet.calls";
/** A code typed on the welcome page before the call was open: the next Meet call joins it. */
export const PENDING_CODE_KEY = "vennmeet.pendingCode";

export const CALL_TTL_MS = 12 * 60 * 60 * 1000;
export const PENDING_TTL_MS = 3 * 60 * 60 * 1000;

const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{6}$`);

export { normalizeCode };

/** Six characters from the code alphabet, as people read them out. */
export function looksLikeCode(code: string): boolean {
  return CODE_RE.test(code);
}

/** Which relay room a code belongs to: a Realia lesson room, or a VennMeet shared layer. */
export function roomTypeOf(code: string): "lesson" | "shared" {
  return isLessonCode(code) ? "lesson" : "shared";
}

/** A Meet call's own address (meet.google.com/abc-defg-hij), as opposed to Meet's home page or a landing page. */
export function isMeetCallPath(pathname: string): boolean {
  return /^\/[a-z]{3,4}-[a-z]{3,4}-[a-z]{3,4}\/?$/.test(pathname);
}

export type Calls = Record<string, CallRecord>;

/** The room this Meet call is in, if it was joined recently enough to rejoin. */
export function callForPath(calls: Calls | undefined, path: string, now: number): CallRecord | null {
  const c = calls?.[path];
  return c && now - c.at < CALL_TTL_MS ? c : null;
}

/** The calls map without stale entries, and with this call set (or removed, for null). */
export function withCall(calls: Calls | undefined, path: string, call: CallRecord | null, now: number): Calls {
  const out: Calls = {};
  for (const [p, c] of Object.entries(calls ?? {})) if (now - c.at < CALL_TTL_MS && p !== path) out[p] = c;
  if (call) out[path] = call;
  return out;
}

export interface PendingCode {
  code: string;
  at: number;
}

/** A code typed on the welcome page, if it is still fresh. */
export function freshPendingCode(p: PendingCode | undefined, now: number): string | null {
  return p && looksLikeCode(p.code) && now - p.at < PENDING_TTL_MS ? p.code : null;
}
