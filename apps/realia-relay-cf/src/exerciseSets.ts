// Homework exercise sets in R2: ex/<id>.json holds the set exactly as the player gets it (already checked by
// @vennmeet/exercises), and the object's custom metadata says whose it is (the fingerprint of the key that saved
// it, never the key), when it was saved, and its title, so a teacher's list needs no object bodies.
import { SET_ID_ALPHABET, SET_ID_LENGTH, SET_ID_RE, type ExerciseSet } from "@vennmeet/exercises";
import { deleteSlides } from "./exerciseSlides";

const PREFIX = "ex/";
/** The address a student opens (deploy/site/worker.js serves the player there). */
export const EXERCISE_LINK_BASE = "https://vennmeet.dev/x/";
/** Enough for years of lessons; a cap so one key can't fill the bucket. */
export const MAX_SETS_PER_KEY = 300;

export interface SetInfo {
  id: string;
  title: string;
  created: string;
  link: string;
}

/** 12 characters from the readable alphabet, evenly (bytes that would skew the choice are drawn again). */
export function newSetId(): string {
  const n = SET_ID_ALPHABET.length;
  const limit = 256 - (256 % n);
  let out = "";
  while (out.length < SET_ID_LENGTH) {
    for (const b of crypto.getRandomValues(new Uint8Array(SET_ID_LENGTH * 2))) {
      if (b < limit && out.length < SET_ID_LENGTH) out += SET_ID_ALPHABET[b % n];
    }
  }
  return out;
}

const keyOf = (id: string) => `${PREFIX}${id}.json`;
const linkOf = (id: string) => EXERCISE_LINK_BASE + id;

/** Stores a checked set under a new id. Returns the id and the link to send the student. */
export async function saveSet(bucket: R2Bucket, set: ExerciseSet, owner: string, now: Date = new Date()): Promise<SetInfo> {
  let id = newSetId();
  for (let tries = 0; (await bucket.head(keyOf(id))) && tries < 5; tries++) id = newSetId();
  const created = now.toISOString();
  const stored: ExerciseSet = { ...set, id };
  await bucket.put(keyOf(id), JSON.stringify(stored), {
    httpMetadata: { contentType: "application/json; charset=utf-8" },
    // Titles may be in any language; metadata values are kept ASCII.
    customMetadata: { owner, created, title: encodeURIComponent(set.title) },
  });
  return { id, title: set.title, created, link: linkOf(id) };
}

function titleOf(meta: Record<string, string> | undefined): string {
  try {
    return decodeURIComponent(meta?.title ?? "");
  } catch {
    return meta?.title ?? "";
  }
}

/** The sets saved with this key, newest first. */
export async function listSets(bucket: R2Bucket, owner: string): Promise<SetInfo[]> {
  const out: SetInfo[] = [];
  let cursor: string | undefined;
  do {
    // include customMetadata (older type definitions lack the field)
    const page = await bucket.list({ prefix: PREFIX, cursor, include: ["customMetadata"] } as R2ListOptions);
    for (const o of page.objects) {
      if (o.customMetadata?.owner !== owner) continue;
      const id = o.key.slice(PREFIX.length, -".json".length);
      if (!SET_ID_RE.test(id)) continue;
      out.push({ id, title: titleOf(o.customMetadata), created: o.customMetadata?.created ?? o.uploaded.toISOString(), link: linkOf(id) });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return out.sort((a, b) => b.created.localeCompare(a.created));
}

/** Whose the set is: the fingerprint of the key that saved it, or null if there is no such set. */
export async function ownerOf(bucket: R2Bucket, id: string): Promise<string | null> {
  if (!SET_ID_RE.test(id)) return null;
  const head = await bucket.head(keyOf(id));
  return head ? (head.customMetadata?.owner ?? "") : null;
}

/** Deletes a set and its slides, only for the key that saved it. */
export async function deleteSet(bucket: R2Bucket, id: string, owner: string): Promise<"deleted" | "missing" | "not-yours"> {
  if (!SET_ID_RE.test(id)) return "missing";
  const head = await bucket.head(keyOf(id));
  if (!head) return "missing";
  if (head.customMetadata?.owner !== owner) return "not-yours";
  await bucket.delete(keyOf(id));
  await deleteSlides(bucket, id);
  return "deleted";
}

/** The set's JSON as stored (no owner in it), or null. */
export async function loadSetJson(bucket: R2Bucket, id: string): Promise<string | null> {
  if (!SET_ID_RE.test(id)) return null;
  const o = await bucket.get(keyOf(id));
  return o ? o.text() : null;
}
