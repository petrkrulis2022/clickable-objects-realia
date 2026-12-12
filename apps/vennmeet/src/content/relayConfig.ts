// Where the shared layer finds its relay. One place, so nothing is hardcoded to a laptop.
//
// The production relay is the default: two people install the extension and a shared layer works, with no setup.
// An override can be saved in the popup (Advanced) for a staging or local relay.
//
// The call pages are https, and Chrome refuses a plain ws:// connection from an https page as mixed content,
// except to localhost. So the override accepts https/wss anywhere, and http/ws only for localhost. Anything else
// is ignored and the default is used.
//
// Reading this setting is not network activity, and it is only read when a shared layer is proposed or joined
// (docs/SPEC-VENNMEET.md: with no shared layer open, no socket is ever opened).

export const DEFAULT_RELAY = "https://relay.vennmeet.dev";
/** One server setting for the whole extension: the lesson layer and the shared layer use the same relay. */
export { RELAY_KEY } from "../realia/relayConfig";
import { RELAY_KEY, UPLOAD_KEY_KEY } from "../realia/relayConfig";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The WebSocket base of a relay address a person typed (wss://host or ws://localhost:port), or null if a call page can't use it. */
export function parseRelay(input: unknown): string | null {
  if (typeof input !== "string") return null;
  let text = input.trim();
  if (!text) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const secure = url.protocol === "https:" || url.protocol === "wss:";
  const plain = url.protocol === "http:" || url.protocol === "ws:";
  if (!secure && !plain) return null;
  if (plain && !LOCAL_HOSTS.has(url.hostname)) return null;
  return `${secure ? "wss" : "ws"}://${url.host}`; // host keeps a port
}

/** The saved override if it is usable, otherwise the production relay. */
export function resolveRelay(saved: unknown): string {
  return parseRelay(saved) ?? (parseRelay(DEFAULT_RELAY) as string);
}

export type SharedIntent = { type: "propose" } | { type: "join"; code: string };

/**
 * Proposing asks the relay for a new room (it picks the code); joining and rejoining go to the room by its code.
 * A host's key goes with a proposal only: with paid plans on, creating a room needs one; joining never does.
 */
export function sharedLayerUrl(wsBase: string, intent: SharedIntent, hostKey = ""): string {
  if (intent.type === "join") return `${wsBase}/shared/${encodeURIComponent(intent.code)}`;
  return `${wsBase}/shared/new${hostKey ? `?k=${encodeURIComponent(hostKey)}` : ""}`;
}

/** The host's VennMeet key (a paid, trial or pilot key), or "" if none is saved. */
export async function savedHostKey(): Promise<string> {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return "";
  const v = (await chrome.storage.local.get(UPLOAD_KEY_KEY))[UPLOAD_KEY_KEY];
  return typeof v === "string" ? v.trim() : "";
}

/** The relay to use right now, read from storage. */
export async function relayWsBase(): Promise<string> {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return resolveRelay(undefined);
  const saved = await chrome.storage.local.get(RELAY_KEY);
  return resolveRelay(saved[RELAY_KEY]);
}
