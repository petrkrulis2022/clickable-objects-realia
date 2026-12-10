import { isValidGeneratedAudioFile, loadValidPack, PACK_ID_RE, PackValidationError, type LessonPack } from "@realia/shared";
import { BUNDLED } from "./bundledPacks";
import { lessonMarker } from "./retention";

// The same rules as the Node relay's pack store (apps/realia-relay/src/packs.ts), over R2 instead of a folder:
//   built-in lessons   bundled into the Worker, read-only; never in the extension (a lesson file holds every answer)
//   saved lessons      R2  packs/<id>.json, packs/<id>/audio/<file>, packs/<id>/plan.md
//   links              R2  tokens/<id>   — a lesson is read only at /packs/<id>/<token>
// Every pack is validated on the way in and on the way out. Never an image: coursebook photos never reach the relay.

export interface PackSummary {
  id: string;
  title: string;
  custom: boolean;
}

export interface SavePackInput {
  pack: unknown;
  /** file name -> base64 mp3 */
  audio?: Record<string, string>;
  plan?: string;
  /** To save over an existing lesson: its link's token. */
  token?: string;
}

const MAX_AUDIO_FILE_BYTES = 2 * 1024 * 1024;
const MAX_PLAN_CHARS = 200_000;

export class PackStoreError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly problems: string[] = [],
  ) {
    super(message);
  }
}

/** An mp3 starts with an ID3 tag or an MPEG frame sync. Anything else (an image, say) is refused. */
function looksLikeMp3(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) return true; // "ID3"
  return bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Constant-time string comparison. */
function sameToken(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "").slice(0, 16);
}

export function createPackStore(bucket: R2Bucket) {
  const bundledCache = new Map<string, LessonPack>();

  const assertId = (id: string) => {
    if (!PACK_ID_RE.test(id)) throw new PackStoreError(`"${id}" is not a pack id`, 400);
  };
  const isBundled = (id: string) => Object.prototype.hasOwnProperty.call(BUNDLED, id);

  function validated(id: string, raw: unknown): LessonPack {
    let pack: LessonPack;
    try {
      pack = loadValidPack(raw);
    } catch (err) {
      if (err instanceof PackValidationError) throw new PackStoreError(`pack "${id}" is invalid`, 422, err.problems);
      throw new PackStoreError(`pack "${id}" could not be read`, 422, [String(err)]);
    }
    if (pack.id !== id) throw new PackStoreError(`pack file "${id}" contains pack "${pack.id}"`, 422);
    return pack;
  }

  /** Normalised, validated pack. Throws PackStoreError(404) if missing, (422) if invalid. A saved lesson wins over a built-in of the same id. */
  async function load(id: string): Promise<LessonPack> {
    assertId(id);
    const saved = await bucket.get(`packs/${id}.json`);
    if (saved) return validated(id, JSON.parse(await saved.text()));
    if (!isBundled(id)) throw new PackStoreError(`pack "${id}" not found`, 404);
    let pack = bundledCache.get(id);
    if (!pack) {
      pack = validated(id, BUNDLED[id]);
      bundledCache.set(id, pack);
    }
    return pack;
  }

  async function tokenFor(id: string): Promise<string> {
    const existing = await bucket.get(`tokens/${id}`);
    if (existing) return existing.text();
    const token = newToken();
    await bucket.put(`tokens/${id}`, token);
    return token;
  }

  async function tokenMatches(id: string, token: string): Promise<boolean> {
    const expected = await bucket.get(`tokens/${id}`);
    return !!expected && sameToken(await expected.text(), token);
  }

  /** Validates, then writes the pack, its audio and its plan. Nothing is written unless all of it is acceptable. */
  async function save(input: SavePackInput): Promise<LessonPack> {
    let pack: LessonPack;
    try {
      pack = loadValidPack(input.pack);
    } catch (err) {
      if (err instanceof PackValidationError) throw new PackStoreError("The pack is invalid", 422, err.problems);
      throw new PackStoreError(err instanceof Error ? err.message : "The pack is invalid", 422);
    }
    if (isBundled(pack.id)) throw new PackStoreError(`"${pack.id}" is a pack shipped with the extension and cannot be replaced`, 409);
    if ((await bucket.head(`packs/${pack.id}.json`)) && !(typeof input.token === "string" && (await tokenMatches(pack.id, input.token)))) {
      throw new PackStoreError(`A lesson called "${pack.id}" already exists. Open it from My lessons to edit it.`, 409);
    }

    const audio = new Map<string, Uint8Array>();
    for (const [file, b64] of Object.entries(input.audio ?? {})) {
      if (!isValidGeneratedAudioFile(file)) throw new PackStoreError(`"${file}" is not an allowed audio file name`, 400);
      if (typeof b64 !== "string") throw new PackStoreError(`audio "${file}" must be base64 text`, 400);
      let bytes: Uint8Array;
      try {
        bytes = fromBase64(b64);
      } catch {
        throw new PackStoreError(`audio "${file}" is not valid base64`, 400);
      }
      if (bytes.length > MAX_AUDIO_FILE_BYTES) throw new PackStoreError(`audio "${file}" is too large`, 413);
      if (!looksLikeMp3(bytes)) throw new PackStoreError(`audio "${file}" is not an mp3`, 415);
      audio.set(file, bytes);
    }

    // Every generated audio path the pack refers to must exist once this save completes.
    const prefix = `/packs/${pack.id}/audio/`;
    for (const card of pack.cards) {
      for (const path of card.audio ? [card.audio.normal, card.audio.slow] : []) {
        if (!path.startsWith(prefix)) continue;
        const file = path.slice(prefix.length);
        if (!audio.has(file) && !(await bucket.head(`packs/${pack.id}/audio/${file}`))) {
          throw new PackStoreError(`card "${card.id}" refers to audio "${file}" that was not provided`, 422);
        }
      }
    }

    if (input.plan !== undefined && (typeof input.plan !== "string" || input.plan.length > MAX_PLAN_CHARS)) {
      throw new PackStoreError("The plan must be text", 400);
    }

    for (const [file, bytes] of audio) await bucket.put(`packs/${pack.id}/audio/${file}`, bytes, { httpMetadata: { contentType: "audio/mpeg" } });
    if (input.plan !== undefined) await bucket.put(`packs/${pack.id}/plan.md`, input.plan);
    await bucket.put(`packs/${pack.id}.json`, JSON.stringify(pack));
    await tokenFor(pack.id); // generated when the pack is saved
    await touch(pack.id);
    return pack;
  }

  /** A lesson was saved, played or opened: it isn't deleted for another 12 months (retention.ts). */
  async function touch(id: string): Promise<void> {
    if (PACK_ID_RE.test(id)) await bucket.put(lessonMarker(id), "");
  }

  /** The lesson's unguessable link. Teacher only. */
  async function linkFor(id: string): Promise<string> {
    await load(id); // only for a lesson that exists and is valid
    return `/packs/${id}/${await tokenFor(id)}`;
  }

  /** The lesson, if the token is its token; otherwise 404, the same as a lesson that doesn't exist. */
  async function loadWithToken(id: string, token: string): Promise<LessonPack> {
    if (!PACK_ID_RE.test(id) || !(await tokenMatches(id, token))) throw new PackStoreError("not found", 404);
    const pack = await load(id);
    await touch(id);
    return pack;
  }

  async function list(): Promise<PackSummary[]> {
    const out: PackSummary[] = [];
    const saved = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await bucket.list({ prefix: "packs/", delimiter: "/", cursor });
      for (const obj of page.objects) {
        const m = obj.key.match(/^packs\/([^/]+)\.json$/);
        if (m) saved.add(m[1]);
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    for (const id of Object.keys(BUNDLED)) {
      try {
        out.push({ id, title: (await load(id)).title, custom: false });
      } catch {
        /* an invalid pack is not offered */
      }
    }
    for (const id of saved) {
      if (isBundled(id)) continue;
      try {
        out.push({ id, title: (await load(id)).title, custom: true });
      } catch {
        /* an invalid pack is not offered */
      }
    }
    return out;
  }

  /** A generated audio file, or null. Never anything outside the pack's audio directory. */
  async function audioFile(id: string, file: string): Promise<R2ObjectBody | null> {
    if (!PACK_ID_RE.test(id) || !isValidGeneratedAudioFile(file)) return null;
    return bucket.get(`packs/${id}/audio/${file}`);
  }

  async function plan(id: string): Promise<string | null> {
    if (!PACK_ID_RE.test(id)) return null;
    const obj = await bucket.get(`packs/${id}/plan.md`);
    return obj ? obj.text() : null;
  }

  return { load, save, list, audioFile, plan, linkFor, loadWithToken, touch };
}

export type PackStore = ReturnType<typeof createPackStore>;
