// Upload keys for pilot teachers: each teacher gets their own, named, so one can be revoked without touching
// the others. The relay's own UPLOAD_KEY stays the master: it saves lessons too, and only it can create, list
// or revoke teacher keys (deploy/teacher-key.mjs).
//
// A key is never stored. R2 holds keys/<sha256 of the key>, with the name it was issued to and when, so the
// relay can check a key and you can revoke one by name. The privacy page says this; change both together.

const PREFIX = "keys/";
/** A key's name: the teacher it was issued to, as a short label (letters, digits, dot, dash, underscore). */
export const KEY_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/;

async function fingerprint(key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function newKey(): string {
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

/** True if this is a key issued to a teacher and not revoked. */
export async function isTeacherKey(bucket: R2Bucket, key: string | null): Promise<boolean> {
  if (!key || key.length > 200) return false;
  return (await bucket.head(PREFIX + (await fingerprint(key)))) !== null;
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
