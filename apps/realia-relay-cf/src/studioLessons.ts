// Lessons from the teacher studio, for the teacher's VennMeet extension: studio/lessons/<id>.json holds the lesson's
// title, its Venn deck (already checked by @vennmeet/shared's checkDeck, the extension's own import rules, with size
// limits) and, if the homework was published, the exercise set's id. The object's custom metadata says whose it is
// (the fingerprint of the key that saved it, never the key), when it was saved, its title and the set's id, so a
// teacher's list needs no object bodies. Nothing of the teacher's materials is ever here: only the finished deck.
import { SET_ID_RE } from "@vennmeet/exercises";
import type { Deck } from "@vennmeet/shared";
import { newSetId } from "./exerciseSets";

const PREFIX = "studio/lessons/";
/** The same cap as exercise sets: years of lessons, and one key can't fill the bucket. */
export const MAX_LESSONS_PER_KEY = 300;
export const MAX_LESSON_TITLE = 200;
/** Lesson ids look like exercise-set ids: 12 characters from the readable alphabet. */
export const LESSON_ID_RE = SET_ID_RE;

export interface LessonInfo {
  id: string;
  title: string;
  created: string;
  exerciseSetId?: string;
}

export interface StoredLesson extends LessonInfo {
  deck: Deck;
}

const keyOf = (id: string) => `${PREFIX}${id}.json`;

function titleOf(meta: Record<string, string> | undefined): string {
  try {
    return decodeURIComponent(meta?.title ?? "");
  } catch {
    return meta?.title ?? "";
  }
}

/** Stores a checked lesson under a new id. */
export async function saveLesson(bucket: R2Bucket, lesson: { title: string; deck: Deck; exerciseSetId?: string }, owner: string, now: Date = new Date()): Promise<LessonInfo> {
  let id = newSetId();
  for (let tries = 0; (await bucket.head(keyOf(id))) && tries < 5; tries++) id = newSetId();
  const created = now.toISOString();
  const info: LessonInfo = { id, title: lesson.title, created, ...(lesson.exerciseSetId ? { exerciseSetId: lesson.exerciseSetId } : {}) };
  const stored: StoredLesson = { ...info, deck: lesson.deck };
  await bucket.put(keyOf(id), JSON.stringify(stored), {
    httpMetadata: { contentType: "application/json; charset=utf-8" },
    // Titles may be in any language; metadata values are kept ASCII.
    customMetadata: { owner, created, title: encodeURIComponent(lesson.title), ...(lesson.exerciseSetId ? { exerciseSetId: lesson.exerciseSetId } : {}) },
  });
  return info;
}

/** The lessons saved with this key, newest first. */
export async function listLessons(bucket: R2Bucket, owner: string): Promise<LessonInfo[]> {
  const out: LessonInfo[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: PREFIX, cursor, include: ["customMetadata"] } as R2ListOptions);
    for (const o of page.objects) {
      if (o.customMetadata?.owner !== owner) continue;
      const id = o.key.slice(PREFIX.length, -".json".length);
      if (!LESSON_ID_RE.test(id)) continue;
      const set = o.customMetadata?.exerciseSetId;
      out.push({ id, title: titleOf(o.customMetadata), created: o.customMetadata?.created ?? o.uploaded.toISOString(), ...(set && SET_ID_RE.test(set) ? { exerciseSetId: set } : {}) });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return out.sort((a, b) => b.created.localeCompare(a.created));
}

/** One lesson, only for the key that saved it. */
export async function loadLesson(bucket: R2Bucket, id: string, owner: string): Promise<StoredLesson | "missing" | "not-yours"> {
  if (!LESSON_ID_RE.test(id)) return "missing";
  const o = await bucket.get(keyOf(id));
  if (!o) return "missing";
  if (o.customMetadata?.owner !== owner) return "not-yours";
  return JSON.parse(await o.text()) as StoredLesson;
}

/** Deletes a lesson, only for the key that saved it. */
export async function deleteLesson(bucket: R2Bucket, id: string, owner: string): Promise<"deleted" | "missing" | "not-yours"> {
  if (!LESSON_ID_RE.test(id)) return "missing";
  const head = await bucket.head(keyOf(id));
  if (!head) return "missing";
  if (head.customMetadata?.owner !== owner) return "not-yours";
  await bucket.delete(keyOf(id));
  return "deleted";
}
