// Where the extension finds the relay. One place, so nothing is hardcoded to a laptop.
//
// The production relay is the default: a teacher installs the extension and it connects, with
// no setup. An override can be saved in the popup (Advanced) for a staging or local relay.
//
// Meet is https, and Chrome refuses a plain ws:// connection from an https page as mixed
// content, except to localhost. So the override accepts https/wss anywhere, and http/ws
// only for localhost. Anything else is ignored and the default is used.

export const DEFAULT_RELAY = "https://relay.vennmeet.dev";
/** The student instructions page the teacher sends to a student. */
export const STUDENT_GUIDE_URL = "https://vennmeet.dev/join";

export const RELAY_KEY = "vennmeet.relayUrl";
export const UPLOAD_KEY_KEY = "vennmeet.uploadKey";

export interface RelayAddress {
  /** For fetch(): https://host (or http://localhost:port) with no trailing slash. */
  http: string;
  /** For WebSocket: wss://host (or ws://localhost:port). */
  ws: string;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** What a person typed, as a relay address — or null if it can't be one Meet is allowed to talk to. */
export function parseRelay(input: unknown): RelayAddress | null {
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
  const host = url.host; // keeps a port
  return secure ? { http: `https://${host}`, ws: `wss://${host}` } : { http: `http://${host}`, ws: `ws://${host}` };
}

/** The saved override if it is usable, otherwise the production relay. */
export function resolveRelay(saved: unknown): RelayAddress {
  return parseRelay(saved) ?? (parseRelay(DEFAULT_RELAY) as RelayAddress);
}

// --- The address in use, kept current from storage. Everything that talks to the relay asks here.

let current: RelayAddress = resolveRelay(undefined);
let uploadKey = "";

const hasStorage = typeof chrome !== "undefined" && !!chrome.storage?.local;

/** Resolves once the saved address has been read; await it before the first request. */
export const relayReady: Promise<void> = hasStorage
  ? chrome.storage.local.get([RELAY_KEY, UPLOAD_KEY_KEY]).then((r) => {
      current = resolveRelay(r[RELAY_KEY]);
      uploadKey = typeof r[UPLOAD_KEY_KEY] === "string" ? (r[UPLOAD_KEY_KEY] as string) : "";
    })
  : Promise.resolve();

if (hasStorage) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[RELAY_KEY]) current = resolveRelay(changes[RELAY_KEY].newValue);
    if (changes[UPLOAD_KEY_KEY]) uploadKey = typeof changes[UPLOAD_KEY_KEY].newValue === "string" ? (changes[UPLOAD_KEY_KEY].newValue as string) : "";
  });
}

export const relayHttp = (): string => current.http;
export const relayWs = (): string => current.ws;
/** The key for saving lessons on a relay that asks for one; empty if none is set. */
export const relayUploadKey = (): string => uploadKey;
/** A relay path as a full URL, once the saved address has been read. */
export async function relayUrl(path: string): Promise<string> {
  await relayReady;
  return `${current.http}${path}`;
}
