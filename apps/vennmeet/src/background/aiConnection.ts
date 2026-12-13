import { isProviderId, providerInfo, type Connection } from "@vennmeet/ai";
import { AI_KEY, type AiStatus } from "../aiProtocol";

// The applicant's AI connection: chrome.storage.local only (never sync, so it never leaves this browser through
// Google either). Read by the service worker, which alone sends the key, to the provider. Never logged, never sent
// to the VennMeet relay, and shown back only masked.

/** What is stored under AI_KEY, if it is usable. */
export function parseStoredAi(v: unknown): Connection | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!isProviderId(o.provider) || typeof o.apiKey !== "string" || !o.apiKey.trim()) return null;
  const model = typeof o.model === "string" && o.model.trim() ? o.model.trim() : undefined;
  return { provider: o.provider, apiKey: o.apiKey.trim(), ...(model ? { model } : {}) };
}

/** "sk-…abcd": enough to tell two keys apart, never enough to use one. Short keys show nothing of themselves. */
export function maskKey(key: string): string {
  const k = key.trim();
  if (k.length < 12) return "•••";
  return `${k.slice(0, 3)}…${k.slice(-4)}`;
}

/** The connection as anyone but the service worker may see it. `withMask` only for the popup. */
export function statusOf(conn: Connection | null, withMask: boolean): AiStatus {
  if (!conn) return { connected: false };
  const info = providerInfo(conn.provider);
  return {
    connected: true,
    provider: conn.provider,
    label: info.label,
    model: conn.model || info.defaultModel,
    ...(withMask ? { masked: maskKey(conn.apiKey) } : {}),
  };
}

export async function loadAi(): Promise<Connection | null> {
  return parseStoredAi((await chrome.storage.local.get(AI_KEY))[AI_KEY]);
}

export async function saveAi(conn: Connection): Promise<void> {
  await chrome.storage.local.set({ [AI_KEY]: { provider: conn.provider, apiKey: conn.apiKey, model: conn.model ?? "" } });
}

export async function removeAi(): Promise<void> {
  await chrome.storage.local.remove(AI_KEY);
}
