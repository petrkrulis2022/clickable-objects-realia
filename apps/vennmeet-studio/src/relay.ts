import { validateExerciseSet, type ExerciseSet } from "@vennmeet/exercises";
import type { Deck } from "@vennmeet/shared";

// The relay's studio API (apps/realia-relay-cf/src/studio.ts). Every call carries the teacher's VennMeet key as
// "Authorization: Bearer"; nothing else of theirs goes with it except what each call is for. The teacher's own AI
// key never comes here.

export const LIVE_RELAY = "https://relay.vennmeet.dev";
const LOCAL_RELAY_RE = /^http:\/\/(localhost|127\.0\.0\.1):\d{2,5}$/;

/**
 * The relay. On the live site, always relay.vennmeet.dev. On a local copy of the site (localhost), ?relay=
 * http://localhost:<port> picks a local relay, as the homework player does; otherwise localhost:8787.
 */
export function relayBase(loc: { hostname: string; search: string }): string {
  const local = loc.hostname === "localhost" || loc.hostname === "127.0.0.1";
  if (!local) return LIVE_RELAY;
  const given = new URLSearchParams(loc.search).get("relay");
  return given && LOCAL_RELAY_RE.test(given) ? given : "http://localhost:8787";
}

export interface Me {
  plan: "master" | "pilot" | "paid";
  until?: string;
  status?: string;
  ok: boolean;
  ai: { available: boolean; usedUsd: number; capUsd: number; resetsOn: string };
}

export interface SetInfo {
  id: string;
  title: string;
  created: string;
  link: string;
}

export interface SlideInfo {
  title: string;
  src: string;
}

export interface LessonInfo {
  id: string;
  title: string;
  created: string;
  exerciseSetId?: string;
}

/** A refusal from the relay: its status, its message (English), and anything else it sent (problems). */
export class RelayError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "RelayError";
  }
  get problems(): string[] {
    return Array.isArray(this.body.problems) ? (this.body.problems as unknown[]).map(String) : [];
  }
}

export class Relay {
  constructor(
    readonly base: string,
    private key: string,
    private f: typeof fetch = (...a) => fetch(...a),
  ) {}

  private async call<T>(method: string, path: string, body?: unknown, auth = true): Promise<T> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (auth) headers.authorization = `Bearer ${this.key}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    let res: Response;
    try {
      res = await this.f(`${this.base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
      throw new RelayError(0, "network");
    }
    let parsed: Record<string, unknown> = {};
    try {
      parsed = (await res.json()) as Record<string, unknown>;
    } catch {
      // not JSON: keep the status
    }
    if (!res.ok) throw new RelayError(res.status, typeof parsed.error === "string" ? parsed.error : `HTTP ${res.status}`, parsed);
    return parsed as T;
  }

  me = () => this.call<Me>("GET", "/studio/me");
  listSets = async () => (await this.call<{ sets: SetInfo[] }>("GET", "/studio/exercises")).sets;
  publishSet = (set: ExerciseSet) => this.call<{ id: string; link: string }>("POST", "/studio/exercises", { set });
  deleteSet = (id: string) => this.call<{ deleted: true }>("DELETE", `/studio/exercises/${encodeURIComponent(id)}`);
  listLessons = async () => (await this.call<{ lessons: LessonInfo[] }>("GET", "/studio/lessons")).lessons;
  sendLesson = (lesson: { title: string; deck: Deck; exerciseSetId?: string }) => this.call<{ id: string }>("POST", "/studio/lessons", { lesson });
  getLesson = (id: string) => this.call<LessonInfo & { deck: unknown }>("GET", `/studio/lessons/${encodeURIComponent(id)}`);
  deleteLesson = (id: string) => this.call<{ deleted: true }>("DELETE", `/studio/lessons/${encodeURIComponent(id)}`);
  /** Replaces a published set's slides (an empty list takes them away). Images as data: URLs. */
  putSlides = (id: string, slides: { title: string; image: string }[]) =>
    this.call<{ slides: SlideInfo[] }>("PUT", `/studio/exercises/${encodeURIComponent(id)}/slides`, { slides: slides.map((s) => (s.title ? s : { image: s.image })) });
  /** A published set's slides, as the student gets them (public): titles and where each picture is. */
  getSlides = async (id: string) => (await this.call<{ slides: SlideInfo[] }>("GET", `/ex/${encodeURIComponent(id)}/slides`, undefined, false)).slides;
  /** One slide's picture, to edit the list (the relay sends it to vennmeet.dev). */
  async slideBlob(src: string): Promise<Blob> {
    if (!/^\/ex\/[A-Za-z0-9]{12}\/slides\/[0-9a-f]{32}$/.test(src)) throw new RelayError(400, "not a slide address");
    let res: Response;
    try {
      res = await this.f(`${this.base}${src}`);
    } catch {
      throw new RelayError(0, "network");
    }
    if (!res.ok) throw new RelayError(res.status, `HTTP ${res.status}`);
    return res.blob();
  }

  /** A published set, as the student gets it (public), checked again before it is shown. */
  async getSet(id: string): Promise<ExerciseSet> {
    const raw = await this.call<unknown>("GET", `/ex/${encodeURIComponent(id)}`, undefined, false);
    const checked = validateExerciseSet(raw);
    if (!checked.ok) throw new RelayError(422, "This exercise set doesn't pass the checks.", { problems: checked.problems });
    return checked.set;
  }
}

/** The homework link of a set id. */
export const homeworkLink = (id: string) => `https://vennmeet.dev/x/${id}`;
