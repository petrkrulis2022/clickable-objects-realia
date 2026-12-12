// Upload keys for pilot teachers: each teacher gets their own, named, so one can be revoked without touching
// the others. The relay's own UPLOAD_KEY stays the master: it saves lessons too, and only it can create, list
// or revoke teacher keys (deploy/teacher-key.mjs).
//
// A key is never stored. R2 holds keys/<sha256 of the key>, with the name it was issued to and when, so the
// relay can check a key and you can revoke one by name. The privacy page says this; change both together.

const PREFIX = "keys/";
/** A key's name: the teacher it was issued to, as a short label (letters, digits, dot, dash, underscore). */
export const KEY_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/;

export async function fingerprint(key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function newKey(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return "vmk_" + Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

export interface TeacherKeyInfo {
  name: string;
  created: string;
}

/** Every issued key's name and date (never the key). */
export async function listTeacherKeys(bucket: R2Bucket): Promise<TeacherKeyInfo[]> {
  const out: TeacherKeyInfo[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: PREFIX, cursor, include: ["customMetadata"] } as R2ListOptions);
    for (const o of page.objects) out.push({ name: o.customMetadata?.name ?? "?", created: o.customMetadata?.created ?? o.uploaded.toISOString() });
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** What a key gives: a pilot key never runs out; a paid key (src/billing.ts) runs until the end of what was paid for. */
export interface KeyAccess {
  plan: "pilot" | "paid";
  /** ISO time a paid key stops working; absent for a pilot key. */
  until?: string;
  /** The subscription's status at Paddle (trialing, active, past_due, canceled, paused), for a paid key. */
  status?: string;
  /** False once a paid key's time is over. */
  ok: boolean;
}

/** The key's access, or null if it isn't a key the relay issued (or it was revoked). */
export async function keyAccess(bucket: R2Bucket, key: string | null, now: Date = new Date()): Promise<KeyAccess | null> {
  if (!key || key.length > 200) return null;
  const o = await bucket.head(PREFIX + (await fingerprint(key)));
  if (!o) return null;
  const until = o.customMetadata?.until;
  if (!until) return { plan: "pilot", ok: true };
  return { plan: "paid", until, status: o.customMetadata?.status, ok: Date.parse(until) > now.getTime() };
}

/** True if this is a key issued to a teacher, not revoked, and (for a paid key) not run out. */
export async function isTeacherKey(bucket: R2Bucket, key: string | null): Promise<boolean> {
  return (await keyAccess(bucket, key))?.ok === true;
}

/** A new key for this name, shown once; null if the name already has one (revoke it first to replace it). */
export async function createTeacherKey(bucket: R2Bucket, name: string): Promise<string | null> {
  if ((await listTeacherKeys(bucket)).some((k) => k.name === name)) return null;
  const key = newKey();
  await bucket.put(PREFIX + (await fingerprint(key)), "", { customMetadata: { name, created: new Date().toISOString() } });
  return key;
}

/** Revokes this name's key(s). Returns how many were revoked. */
export async function revokeTeacherKey(bucket: R2Bucket, name: string): Promise<number> {
  const doomed: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: PREFIX, cursor, include: ["customMetadata"] } as R2ListOptions);
    for (const o of page.objects) if (o.customMetadata?.name === name) doomed.push(o.key);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  if (doomed.length) await bucket.delete(doomed);
  return doomed.length;
}
