import type { LessonPack, NoteCard } from "./types.js";

// Teacher notes: how a line is read for colour, and the draft flags.
// One function for the teacher panel and for the editor's preview, so
// what the teacher approves is exactly what she sees in the lesson.

/** A model-written answer still to confirm. */
export const FLAG_CHECK = "⚑ check";
/** A draft line the keep-words check could not find in the teacher's PDF. */
export const FLAG_NOT_IN_PDF = "⚑ not in your PDF";
export const FLAG_MARK = "⚑";

export interface Segment {
  text: string;
  /** What the teacher says aloud: inside double quotes. */
  spoken: boolean;
  /** The answer: everything after a → arrow. Never spoken. */
  answer?: boolean;
}

const OPENERS = new Set(['"', "“"]);
const CLOSERS = new Set(['"', "”"]);

/** One line split into spoken, plain and answer parts, or null if its quotes don't balance. */
export function splitNarrative(text: string): Segment[] | null {
  const arrow = text.indexOf("→");
  const head = arrow >= 0 ? text.slice(0, arrow) : text;
  const tail = arrow >= 0 ? text.slice(arrow) : "";
  const segments: Segment[] = [];
  let start = 0;
  let openAt = -1;
  for (let i = 0; i < head.length; i++) {
    const ch = head[i];
    if (openAt < 0) {
      if (ch === "”") return null;
      if (OPENERS.has(ch)) {
        if (i > start) segments.push({ text: head.slice(start, i), spoken: false });
        openAt = i;
      }
    } else if (CLOSERS.has(ch)) {
      segments.push({ text: head.slice(openAt, i + 1), spoken: true });
      start = i + 1;
      openAt = -1;
    } else if (ch === "“") {
      return null;
    }
  }
  if (openAt >= 0) return null;
  if (start < head.length) segments.push({ text: head.slice(start), spoken: false });
  if (tail) segments.push({ text: tail, spoken: false, answer: true });
  return segments;
}

function plain(text: string): Segment[] {
  const arrow = text.indexOf("→");
  return arrow < 0 ? [{ text, spoken: false }] : [{ text: text.slice(0, arrow), spoken: false }, { text: text.slice(arrow), spoken: false, answer: true }];
}

/** Segments per line. One unbalanced quote leaves the whole card plain (answers still stand out), so a stray mark can't colour the rest. */
export function noteSegments(card: NoteCard): Segment[][] {
  const split = card.lines.map(splitNarrative);
  if (split.some((s) => s === null)) return card.lines.map(plain);
  return split as Segment[][];
}

/** The 1-based line numbers whose quotes don't balance — so the editor can name them. */
export function unbalancedLines(card: NoteCard): number[] {
  return card.lines.flatMap((l, i) => (splitNarrative(l) === null ? [i + 1] : []));
}

export interface FlagCount {
  check: number;
  notInPdf: number;
}

/** Every ⚑ left in a draft, by kind. A lesson with any cannot be approved or saved. */
export function countFlags(pack: LessonPack): FlagCount {
  const texts: string[] = pack.draggables.map((d) => d.label);
  for (const item of pack.items) {
    texts.push(item.prompt);
    for (const card of item.notes ?? []) texts.push(card.title, ...card.lines);
    if (item.slide) texts.push(item.slide.heading, item.slide.subheading ?? "", ...item.slide.lines);
  }
  let check = 0;
  let notInPdf = 0;
  for (const t of texts) {
    check += t.split(FLAG_CHECK).length - 1;
    notInPdf += t.split(FLAG_NOT_IN_PDF).length - 1;
  }
  return { check, notInPdf };
}

/** "2 answers to check, 1 line not in your PDF", or "" when there is nothing left. */
export function describeFlags({ check, notInPdf }: FlagCount): string {
  const parts: string[] = [];
  if (check) parts.push(`${check} ${check === 1 ? "answer" : "answers"} to check`);
  if (notInPdf) parts.push(`${notInPdf} ${notInPdf === 1 ? "line" : "lines"} not in your PDF`);
  return parts.join(", ");
}
