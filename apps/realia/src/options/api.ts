import { loadValidPack, type FlagCount, type LessonPack } from "@realia/shared";
import { getLessonLink, rememberLessonLink } from "../content/pack";
import { relayHttp, relayUploadKey, relayUrl } from "../content/relayConfig";

// The options page's only two services. Keys live on them, never here:
// this page sends photos and the brief to meeting-assist, and an
// approved pack to the relay — nothing goes anywhere else.
export const ASSIST_URL = "http://localhost:8790";

export type Door = "coursebook" | "last-lesson" | "scratch";

export interface LessonBrief {
  door: Door;
  lengthMinutes: number;
  format: "one-to-one" | "group";
  level: string;
  firstLanguage: string;
  doneAndNew: string;
  focus?: string;
}

export interface RawMaterial {
  kind: "text" | "pdf" | "docx" | "audio" | "image";
  filename: string;
  text?: string;
  base64?: string;
  mediaType?: string;
}

export interface TeachNormally {
  exercise: string;
  why: string;
}

export interface DraftLesson {
  pack: LessonPack;
  plan: string;
  summary: string;
  teachNormally: TeachNormally[];
  attempts: number;
}

/** A failed request, with the details the teacher should see (validation problems, the model's raw output). */
export class ServiceError extends Error {
  constructor(
    message: string,
    readonly problems: string[] = [],
    readonly raw = "",
  ) {
    super(message);
  }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new ServiceError(
      url.startsWith(ASSIST_URL)
        ? "Couldn't reach meeting-assist (pnpm dev:meeting-assist) — is it running?"
        : `Couldn't reach the lesson server (${relayHttp()}). Check your internet connection and try again.`,
    );
  }
  const body = (await res.json().catch(() => ({}))) as { error?: string; problems?: string[]; raw?: string };
  if (!res.ok) throw new ServiceError(body.error ?? `Request failed (${res.status})`, body.problems ?? [], body.raw ?? "");
  return body as T;
}

function postJson<T>(url: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  return call<T>(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
}

export function assistStatus() {
  return call<{ anthropic: boolean; elevenLabs: boolean; model: string }>(`${ASSIST_URL}/status`);
}

export async function draftLesson(body: {
  brief: LessonBrief;
  materials: RawMaterial[];
  referencePack?: LessonPack;
  lastLesson?: unknown;
}): Promise<DraftLesson> {
  const { draft } = await postJson<{ draft: DraftLesson }>(`${ASSIST_URL}/plan/draft`, { product: "realia", ...body });
  // Validated by the service; validated again here — never show or load an invalid pack.
  return { ...draft, pack: loadValidPack(draft.pack) };
}

export async function regenerateActivity(body: { brief: LessonBrief; pack: LessonPack; plan: string; activityId: string }): Promise<LessonPack> {
  const { draft } = await postJson<{ draft: { pack: LessonPack } }>(`${ASSIST_URL}/plan/draft`, {
    product: "realia",
    mode: "regenerate",
    ...body,
  });
  return loadValidPack(draft.pack);
}

export interface RecordedAudio {
  pack: LessonPack;
  audio: Record<string, string>;
  voiced: string[];
  silent: string[];
  reason?: string;
}

/** At approval: record every new word (normal and slow) with ElevenLabs, once. */
export function recordCardAudio(pack: LessonPack): Promise<RecordedAudio> {
  return postJson<RecordedAudio>(`${ASSIST_URL}/plan/audio`, { pack });
}

/**
 * `plan` is the generated teaching plan; a pasted lesson has none. Keeps the lesson's link the relay returns.
 * Saving over a lesson that already exists is an edit: it needs that lesson's token, and its link stays the same.
 */
export async function savePack(pack: LessonPack, audio: Record<string, string>, plan?: string, token?: string) {
  const url = await relayUrl("/packs");
  const key = relayUploadKey();
  const saved = await postJson<{ ok: true; packId: string; link: string }>(
    url,
    { pack, audio, ...(plan ? { plan } : {}), ...(token ? { token } : {}) },
    key ? { "x-upload-key": key } : {},
  );
  await rememberLessonLink(saved.packId, saved.link);
  return saved;
}

/** The token in this browser's link for a lesson, if it has one: what lets it save an edit. */
export async function lessonToken(packId: string): Promise<string | undefined> {
  return (await getLessonLink(packId))?.split("/").pop();
}

/** My lesson plan, drafted: her words kept, structure added, every line checked against her text. */
export interface LessonPlanDraft {
  pack: LessonPack;
  /** The PDF had no text to check against (a scan). */
  unchecked: boolean;
  flags: FlagCount;
  attempts: number;
}

export async function draftFromLessonPlan(materials: RawMaterial[], translationLang: string): Promise<LessonPlanDraft> {
  const { draft } = await postJson<{ draft: LessonPlanDraft }>(`${ASSIST_URL}/plan/draft`, {
    product: "realia",
    mode: "lesson-plan",
    materials,
    ...(translationLang ? { translationLang } : {}),
  });
  // A draft may carry ⚑ marks — for review only; the relay refuses to save one.
  return { ...draft, pack: loadValidPack(draft.pack, { allowFlags: true }) };
}

/** A lesson's link, or a plain-words error: the file can only be read through it. */
async function linkOrThrow(packId: string): Promise<string> {
  const link = await getLessonLink(packId);
  if (!link) {
    throw new ServiceError("This browser doesn't have this lesson's link yet. Play it once (as the teacher) or save it here, and it will.");
  }
  return relayUrl(link);
}

export async function listPacks() {
  return call<{ packs: { id: string; title: string; custom: boolean }[] }>(await relayUrl("/packs"));
}

export async function fetchPack(packId: string): Promise<LessonPack> {
  return loadValidPack(await call<unknown>(await linkOrThrow(packId)));
}

/** Last lesson's results for a pack, or null if it hasn't been played yet (or this browser has no link). */
export async function latestSeed(packId: string): Promise<unknown | null> {
  try {
    return await call<unknown>(`${await linkOrThrow(packId)}/seed`);
  } catch {
    return null;
  }
}

export async function fetchPlan(packId: string): Promise<string | null> {
  const link = await getLessonLink(packId);
  if (!link) return null;
  const res = await fetch(await relayUrl(`${link}/plan`)).catch(() => null);
  return res && res.ok ? res.text() : null;
}
