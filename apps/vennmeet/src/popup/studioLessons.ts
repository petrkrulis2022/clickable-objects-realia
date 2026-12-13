import { checkDeck, DECK_LIMITS, DeckImportError, type Deck } from "@vennmeet/shared";

// "From your studio": lessons the teacher sent from the teacher studio (vennmeet.dev/studio) to the relay. The popup
// lists them with the teacher's key; choosing one imports its deck into this browser as a private deck, checked by
// the same validator as a deck file imported in the editor, and remembers the lesson's id so it is imported once.
// The relay answers the extension's pages by CORS, so this needs no new permission.

export interface StudioLessonInfo {
  id: string;
  title: string;
  created: string;
  exerciseSetId?: string;
}

export const STUDIO_OPTION_PREFIX = "studio:";

export type Fetch = typeof fetch;

export type ListResult = { ok: true; lessons: StudioLessonInfo[] } | { ok: false; reason: "key" | "network" | "server" };

const ID_RE = /^[23456789abcdefghjkmnpqrstuvwxyz]{12}$/;

function isLessonInfo(v: unknown): v is StudioLessonInfo {
  const l = v as StudioLessonInfo;
  return !!l && typeof l === "object" && typeof l.id === "string" && ID_RE.test(l.id) && typeof l.title === "string" && typeof l.created === "string";
}

/** The teacher's studio lessons, from the relay (newest first). */
export async function fetchStudioLessons(relayBase: string, key: string, f: Fetch = fetch): Promise<ListResult> {
  let res: Response;
  try {
    res = await f(`${relayBase}/studio/lessons`, { headers: { authorization: `Bearer ${key}` } });
  } catch {
    return { ok: false, reason: "network" };
  }
  if (res.status === 401 || res.status === 403) return { ok: false, reason: "key" };
  if (!res.ok) return { ok: false, reason: "server" };
  try {
    const body = (await res.json()) as { lessons?: unknown };
    return { ok: true, lessons: Array.isArray(body.lessons) ? body.lessons.filter(isLessonInfo) : [] };
  } catch {
    return { ok: false, reason: "server" };
  }
}

/** The lessons not yet imported into this browser (an imported one is in the notes list already). */
export function lessonsToOffer(lessons: StudioLessonInfo[], decks: Record<string, Deck>): StudioLessonInfo[] {
  const have = new Set(Object.values(decks).map((d) => d.studioLessonId).filter(Boolean));
  return lessons.filter((l) => !have.has(l.id));
}

/**
 * The lesson's deck added to the decks, through the shared validator; or, if this lesson was imported before, the
 * deck it became. Throws DeckImportError if the deck doesn't pass.
 */
export function importStudioLesson(lesson: { id: string; deck: unknown }, decks: Record<string, Deck>, newId?: () => string): { decks: Record<string, Deck>; id: string; added: boolean } {
  const existing = Object.values(decks).find((d) => d.studioLessonId === lesson.id);
  if (existing) return { decks, id: existing.id, added: false };
  const deck = checkDeck(lesson.deck, { limits: DECK_LIMITS, newId });
  if (deck.visibility !== "private") throw new DeckImportError("This lesson's notes aren't a private deck.");
  const imported: Deck = { ...deck, studioLessonId: lesson.id };
  return { decks: { ...decks, [imported.id]: imported }, id: imported.id, added: true };
}

/** One lesson with its deck, from the relay; throws with a short reason the popup can show. */
export async function fetchStudioLesson(relayBase: string, key: string, id: string, f: Fetch = fetch): Promise<{ id: string; title: string; deck: unknown }> {
  let res: Response;
  try {
    res = await f(`${relayBase}/studio/lessons/${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${key}` } });
  } catch {
    throw new Error("Couldn't reach the VennMeet server. Try again in a moment.");
  }
  if (res.status === 404) throw new Error("This lesson isn't in your studio any more.");
  if (res.status === 401 || res.status === 403) throw new Error("The studio didn't accept your key. Check it under Your key.");
  if (!res.ok) throw new Error("Couldn't load the lesson. Try again in a moment.");
  const body = (await res.json()) as { id?: unknown; title?: unknown; deck?: unknown };
  return { id, title: typeof body.title === "string" ? body.title : "", deck: body.deck };
}
