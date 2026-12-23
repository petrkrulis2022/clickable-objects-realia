import type { LlmFile, LlmMessage } from "./llm.js";

// What the teacher tells the generator: the student, the level, how long, what about, and their materials. The
// materials exist only in memory, for the length of the requests that carry them: this module never stores them,
// and neither may its callers (the studio keeps them in the page's memory only). Publishers' content is the line.

export const LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;
export type Level = (typeof LEVELS)[number];

/** The language of the teacher's notes (the deck, the A4 sheet). What the teacher says aloud stays English. */
export type NotesLanguage = "cs" | "en";

export type Material =
  /** A PDF, sent whole with the request so its pages reach the model. */
  | { kind: "pdf"; name: string; data: string }
  /** Text: a .txt file or pasted. */
  | { kind: "text"; name: string; text: string }
  /** A web address. The AI can't open it: only the address (and the teacher's note) is sent. */
  | { kind: "link"; url: string; note?: string };

/** Extra exercises after the five usual tabs, in this order: a reading with A–D questions, key word
 *  transformations, correct the mistake. (The teacher's own sentences come last, as translate tabs.) */
export const EXTRAS = ["read", "transform", "correct"] as const;
export type Extra = (typeof EXTRAS)[number];
/** The teacher's own sentences to translate: at most this many, ten to a tab. */
export const MAX_OWN_SENTENCES = 40;
export const OWN_PER_TAB = 10;

export interface ChatTurn {
  role: "user" | "assistant";
  text: string;
}

export interface LessonBrief {
  studentName?: string;
  level: Level;
  /** Length of the lesson in minutes. */
  minutes: number;
  /** Topic or goal, in the teacher's words. */
  topic: string;
  notesLanguage: NotesLanguage;
  /** The student's first language, by name in English, e.g. "Czech". */
  studentLanguage: string;
  teacherNotes?: string;
  /** Extra exercises the teacher asked for, after the five usual tabs. */
  extras?: Extra[];
  /** The teacher's own sentences (in the student's language) to translate, in the teacher's order. */
  ownSentences?: string[];
  materials: Material[];
  /** The planning chat so far: what the teacher and the assistant agreed. The build follows it. */
  chat?: ChatTurn[];
}

/** Text from all the text materials together, at most this much (more is cut, and the prompt says so). */
export const MAX_MATERIAL_CHARS = 150_000;
/** A chat request holds the planning chat's last turns (the relay takes at most 20 messages). */
export const MAX_CHAT_TURNS = 18;

const LANGUAGE_CODES: Record<string, string> = {
  arabic: "ar",
  bulgarian: "bg",
  chinese: "zh",
  croatian: "hr",
  czech: "cs",
  dutch: "nl",
  english: "en",
  french: "fr",
  german: "de",
  greek: "el",
  hungarian: "hu",
  italian: "it",
  japanese: "ja",
  korean: "ko",
  polish: "pl",
  portuguese: "pt",
  romanian: "ro",
  russian: "ru",
  serbian: "sr",
  slovak: "sk",
  slovenian: "sl",
  spanish: "es",
  turkish: "tr",
  ukrainian: "uk",
  vietnamese: "vi",
};

/** The language code for a language name ("Czech" -> "cs"), or undefined if it isn't one we know. */
export function languageCode(name: string): string | undefined {
  return LANGUAGE_CODES[name.trim().toLowerCase()];
}

const EXTRA_NAMES: Record<Extra, string> = { read: "a reading with A–D questions", transform: "key word transformations", correct: "correct the mistake" };

/** The teacher's sentences, cleaned: one line each, no empty lines, at most MAX_OWN_SENTENCES. */
export function ownSentenceList(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*\d+[.)]\s*/, "").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, MAX_OWN_SENTENCES);
}

/** One line per field, for a prompt. Empty fields are left out. */
export function briefLines(brief: LessonBrief): string {
  const lines = [
    brief.studentName?.trim() ? `Student's name: ${brief.studentName.trim()}` : "",
    `Level (CEFR): ${brief.level}`,
    `Length of the lesson: ${brief.minutes} minutes`,
    `Topic or goal: ${brief.topic.trim() || "(not given: take it from the materials and the chat)"}`,
    `Student's first language: ${brief.studentLanguage}`,
    `Language of the teacher's notes: ${brief.notesLanguage === "cs" ? "Czech" : "English"}`,
    brief.teacherNotes?.trim() ? `Teacher's notes: ${brief.teacherNotes.trim()}` : "",
    brief.extras?.length ? `Extra exercises asked for: ${brief.extras.map((x) => EXTRA_NAMES[x]).join(", ")}` : "",
    brief.ownSentences?.length ? `The teacher's own sentences to translate: ${brief.ownSentences.length} (listed with the task)` : "",
  ];
  return lines.filter(Boolean).join("\n");
}

/** The text materials joined, cut at MAX_MATERIAL_CHARS. */
function materialsText(materials: Material[]): string {
  const parts: string[] = [];
  let left = MAX_MATERIAL_CHARS;
  for (const m of materials) {
    if (m.kind !== "text" || !m.text.trim()) continue;
    if (left <= 0) {
      parts.push(`--- ${m.name} ---\n(left out: the materials were too long)`);
      continue;
    }
    const text = m.text.trim();
    const cut = text.length > left;
    parts.push(`--- ${m.name} ---\n${cut ? text.slice(0, left) + "\n(cut here: the materials were too long)" : text}`);
    left -= text.length;
  }
  return parts.join("\n\n");
}

/** The materials, as one message's text and files. Links are listed as text: the AI can't open them. */
export function materialsPart(brief: LessonBrief): { text: string; files: LlmFile[] } {
  const files: LlmFile[] = brief.materials.flatMap((m) => (m.kind === "pdf" ? [{ name: m.name, mediaType: "application/pdf" as const, data: m.data }] : []));
  const sections: string[] = [];
  const text = materialsText(brief.materials);
  if (files.length) sections.push(`The teacher's PDFs are attached: ${files.map((f) => f.name).join(", ")}.`);
  if (text) sections.push(text);
  const links = brief.materials.filter((m): m is Extract<Material, { kind: "link" }> => m.kind === "link");
  if (links.length) {
    sections.push(
      "Links the teacher added. You cannot open them: use only the address and the teacher's note as a hint, and never pretend to know what the page says.\n" +
        links.map((l) => `- ${l.url}${l.note?.trim() ? ` (${l.note.trim()})` : ""}`).join("\n"),
    );
  }
  return { text: sections.length ? sections.join("\n\n") : "(The teacher gave no materials: work from the brief and the chat.)", files };
}

/** The planning chat, as text for a build prompt. */
function chatText(chat: ChatTurn[] | undefined): string {
  if (!chat?.length) return "";
  return chat
    .slice(-MAX_CHAT_TURNS)
    .map((t) => `${t.role === "user" ? "Teacher" : "You"}: ${t.text.trim()}`)
    .join("\n\n");
}

/**
 * The user message for a build step: the brief, the materials (PDFs attached), the planning chat, and the task.
 */
export function buildMessage(brief: LessonBrief, task: string): LlmMessage {
  const m = materialsPart(brief);
  const chat = chatText(brief.chat);
  const text = [
    `LESSON BRIEF\n${briefLines(brief)}`,
    `MATERIALS FROM THE TEACHER (only to see which grammar and words to practise; never copy from them)\n${m.text}`,
    chat ? `THE PLANNING CHAT (what you and the teacher agreed: follow it)\n${chat}` : "",
    `TASK\n${task}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  return m.files.length ? { role: "user", text, files: m.files } : { role: "user", text };
}
