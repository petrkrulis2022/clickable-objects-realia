import type { ExerciseSet } from "@vennmeet/exercises";
import type { ChatTurn, Extra, Level, Material, NotesLanguage } from "@vennmeet/lesson-gen";
import type { Deck } from "@vennmeet/shared";
import { activeChoice, parseAiSettings, type AiChoice, type AiSettings } from "./ai";
import { Relay, type Me } from "./relay";
import type { SlideDraft } from "./slides";
import type { ReviewResult } from "@vennmeet/lesson-gen";
import { store } from "./store";

// The studio's state, in the page's memory. Only the key and the AI choice are kept in the browser (store.ts);
// the materials, the chat and the lesson go when the tab closes, and are never written anywhere by the studio.

export interface Review {
  /** built: just made; stored: a lesson from My lessons; homework: a published set; imported: from a file. */
  source: "built" | "stored" | "homework" | "imported";
  title: string;
  studentName: string;
  notesLanguage: NotesLanguage;
  set?: ExerciseSet;
  deck?: Deck;
  /** Set once the homework is published (or when it was published before). */
  setId?: string;
  link?: string;
  /** Set once the lesson is sent to VennMeet (or when it came from there). */
  lessonId?: string;
  /** Set when the explanation slides couldn't be made during the build. */
  slidesError?: string;
  /** What the second check changed (a set built just now). */
  check?: Pick<ReviewResult, "applied" | "remaining" | "error">;
  /** Slides for the homework page, in order (memory only until saved; src/slides.ts). */
  slides?: SlideDraft[];
  /** Start the slides with a picture of the lesson plan (drawn when they are saved). */
  planSlide?: boolean;
  /** The saved slides of a published set were read from the relay (once). */
  slidesLoaded?: boolean;
  /** The slides changed since they were last saved. */
  slidesDirty?: boolean;
}

export interface BriefFields {
  studentName: string;
  level: Level;
  minutes: number;
  topic: string;
  notesLanguage: NotesLanguage;
  studentLanguage: string;
  teacherNotes: string;
  /** Extra exercises after the five usual tabs. */
  extras: Extra[];
  /** The teacher's own sentences to translate, as typed (one per line). */
  ownSentences: string;
}

export const state = {
  key: "",
  me: null as Me | null,
  relay: null as Relay | null,
  relayBase: "",
  ai: parseAiSettings(store.get("vm-studio-ai")) as AiSettings | null,
  /** The teacher's materials: memory only. */
  materials: [] as Material[],
  brief: { studentName: "", level: "B1", minutes: 60, topic: "", notesLanguage: "en", studentLanguage: "Czech", teacherNotes: "", extras: [], ownSentences: "" } as BriefFields,
  chat: [] as ChatTurn[],
  /** A set that was built and checked when the notes then failed: the notes can be tried again on their own. */
  pendingSet: null as ExerciseSet | null,
  review: null as Review | null,
  importDraft: {} as { deck?: Deck; set?: ExerciseSet },
};

export function saveAiSettings(settings: AiSettings | null): void {
  state.ai = settings;
  if (settings) store.set("vm-studio-ai", JSON.stringify(settings));
  else store.remove("vm-studio-ai");
}

/** The AI a request goes to now. */
export const aiChoice = (): AiChoice | null => activeChoice(state.ai, !!state.me?.ai.available);

/** Forgets everything of this session: the key, and whatever was in memory. The AI choice stays (Remove clears it). */
export function signOutState(): void {
  store.remove("vm-studio-key");
  state.key = "";
  state.me = null;
  state.relay = null;
  state.materials = [];
  state.chat = [];
  state.pendingSet = null;
  state.review = null;
  state.importDraft = {};
}
