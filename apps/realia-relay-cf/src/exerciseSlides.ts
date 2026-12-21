// Slides for a homework link: the explanation the teacher shows before the exercises (a lesson plan, the rule,
// examples), shown by the player's Slides button at vennmeet.dev/x/<id> and kept with the set for the student.
//
// In R2, beside the set (ex/<id>.json) and never inside it, so the set's format doesn't change:
//   exslides/<id>.json            { slides: [{ title, file, type, bytes }] }   the order and the titles
//   exslides/<id>/<file>          one image; <file> is the first 32 hex characters of its SHA-256, so an address
//                                 never changes what it shows (cached for a year)
//
// Only images: PNG, JPEG or WebP, recognised by their first bytes (what the sender calls them must agree). No SVG
// or anything else a browser could run. Teachers send their own slides; pages from a coursebook must never be
// stored here (the slides are public at the link, like the set).
import { SET_ID_RE } from "@vennmeet/exercises";

const PREFIX = "exslides/";
export const MAX_SLIDES = 30;
/** One image, decoded. A 1920×1080 slide is 100–300 KB as WebP or JPEG. */
export const MAX_SLIDE_BYTES = 1_500_000;
/** All the images of one set, decoded. */
export const MAX_SLIDES_TOTAL_BYTES = 12_000_000;
/** The request: base64 is 4/3 of the bytes, plus titles and JSON. */
export const MAX_SLIDES_BODY_BYTES = 17_000_000;
export const MAX_SLIDE_TITLE = 80;

export type SlideType = "image/png" | "image/jpeg" | "image/webp";
export interface StoredSlide {
  title: string;
  file: string;
  type: SlideType;
  bytes: number;
}
export interface CheckedSlide {
  title: string;
  type: SlideType;
  data: Uint8Array;
}

const FILE_RE = /^[0-9a-f]{32}$/;
const manifestKey = (id: string) => `${PREFIX}${id}.json`;
const imageKey = (id: string, file: string) => `${PREFIX}${id}/${file}`;

/** What the first bytes say the image is, or null for anything that isn't a PNG, JPEG or WebP. */
export function sniffImage(b: Uint8Array): SlideType | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 12 && String.fromCharCode(...b.subarray(0, 4)) === "RIFF" && String.fromCharCode(...b.subarray(8, 12)) === "WEBP") return "image/webp";
  return null;
}

function fromBase64(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s) || s.length % 4 !== 0) return null;
  try {
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/**
 * Checks { slides: [{ title?, image: "data:image/webp;base64,…" }] }. Returns the decoded slides, or the
 * problems, each saying where it is. An empty list is allowed: it takes the slides away.
 */
export function checkSlides(body: unknown): { ok: true; slides: CheckedSlide[] } | { ok: false; problems: string[] } {
  const problems: string[] = [];
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, problems: ['send { "slides": [{ "title": "...", "image": "data:image/webp;base64,..." }] }'] };
  const raw = (body as { slides?: unknown }).slides;
  if (!Array.isArray(raw)) return { ok: false, problems: ["slides: must be a list"] };
  if (raw.length > MAX_SLIDES) return { ok: false, problems: [`slides: at most ${MAX_SLIDES}`] };
  const slides: CheckedSlide[] = [];
  let total = 0;
  raw.forEach((s, i) => {
    const at = `slides[${i}]`;
    if (!s || typeof s !== "object" || Array.isArray(s)) return void problems.push(`${at}: must be { title, image }`);
    const o = s as Record<string, unknown>;
    for (const k of Object.keys(o)) if (k !== "title" && k !== "image") problems.push(`${at}: unknown field "${k}"`);
    let title = "";
    if (o.title !== undefined) {
      if (typeof o.title !== "string" || o.title.trim().length > MAX_SLIDE_TITLE || /[\u0000-\u001f\u007f]/.test(o.title)) {
        problems.push(`${at}.title: one line of text, at most ${MAX_SLIDE_TITLE} characters`);
      } else title = o.title.trim();
    }
    const m = typeof o.image === "string" ? /^data:(image\/(?:png|jpeg|webp));base64,(.*)$/s.exec(o.image) : null;
    if (!m) return void problems.push(`${at}.image: must be a PNG, JPEG or WebP as a data: URL (data:image/webp;base64,...)`);
    const data = fromBase64(m[2]);
    if (!data || data.length === 0) return void problems.push(`${at}.image: the base64 isn't valid`);
    if (data.length > MAX_SLIDE_BYTES) return void problems.push(`${at}.image: at most ${Math.round(MAX_SLIDE_BYTES / 1000)} KB (this one is ${Math.round(data.length / 1000)} KB)`);
    const type = sniffImage(data);
    if (!type || type !== m[1]) return void problems.push(`${at}.image: the file isn't the ${m[1]} it says it is`);
    total += data.length;
    slides.push({ title, type, data });
  });
  if (total > MAX_SLIDES_TOTAL_BYTES) problems.push(`slides: at most ${Math.round(MAX_SLIDES_TOTAL_BYTES / 1_000_000)} MB together`);
  return problems.length ? { ok: false, problems } : { ok: true, slides };
}

async function fileName(data: Uint8Array): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return [...hash.subarray(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function readManifest(bucket: R2Bucket, id: string): Promise<StoredSlide[]> {
  if (!SET_ID_RE.test(id)) return [];
  const o = await bucket.get(manifestKey(id));
  if (!o) return [];
  try {
    const parsed = (await o.json()) as { slides?: StoredSlide[] };
    return Array.isArray(parsed.slides) ? parsed.slides.filter((s) => FILE_RE.test(s.file)) : [];
  } catch {
    return [];
  }
}

/** Replaces the set's slides (the set must exist; the caller checks whose it is). Images no slide uses any more go. */
export async function saveSlides(bucket: R2Bucket, id: string, slides: CheckedSlide[]): Promise<StoredSlide[]> {
  const before = await readManifest(bucket, id);
  const stored: StoredSlide[] = [];
  for (const s of slides) {
    const file = await fileName(s.data);
    if (!stored.some((x) => x.file === file)) {
      await bucket.put(imageKey(id, file), s.data, { httpMetadata: { contentType: s.type } });
    }
    stored.push({ title: s.title, file, type: s.type, bytes: s.data.length });
  }
  if (stored.length) {
    await bucket.put(manifestKey(id), JSON.stringify({ slides: stored }), { httpMetadata: { contentType: "application/json; charset=utf-8" } });
  } else {
    await bucket.delete(manifestKey(id));
  }
  const unused = before.filter((b) => !stored.some((s) => s.file === b.file)).map((b) => imageKey(id, b.file));
  if (unused.length) await bucket.delete(unused);
  return stored;
}

/** Everything under exslides/<id>, for when the set itself is deleted. */
export async function deleteSlides(bucket: R2Bucket, id: string): Promise<void> {
  if (!SET_ID_RE.test(id)) return;
  const keys: string[] = [manifestKey(id)];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: `${PREFIX}${id}/`, cursor });
    keys.push(...page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  await bucket.delete(keys);
}

/** The player's list: titles and where each image is (relative to the relay). */
export function publicList(id: string, slides: StoredSlide[]): { slides: { title: string; src: string }[] } {
  return { slides: slides.map((s) => ({ title: s.title, src: `/ex/${id}/slides/${s.file}` })) };
}

/** One image, or null. Only a file the set's list names is served. */
export async function loadSlide(bucket: R2Bucket, id: string, file: string): Promise<{ body: ReadableStream | ArrayBuffer; type: string } | null> {
  if (!SET_ID_RE.test(id) || !FILE_RE.test(file)) return null;
  const slide = (await readManifest(bucket, id)).find((s) => s.file === file);
  if (!slide) return null;
  const o = await bucket.get(imageKey(id, file));
  if (!o) return null;
  return { body: o.body ?? (await o.arrayBuffer()), type: slide.type };
}
