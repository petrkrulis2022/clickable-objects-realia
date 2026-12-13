import type { Card, Deck } from "@vennmeet/shared";

// Live help in an interview: the applicant's own AI reads what the interviewer says (Meet's captions) and shows a
// few short cues in a panel of their own. The cues come from the applicant's own stories and notes, never made up.
//
// Honesty rule (decided 2026-12-13): in a practice interview it runs freely; in a real interview it starts only
// once VennMeet has told the interviewer, with one line in the Meet chat. That gate is canSuggest() below, and the
// wiring must never call the AI without it.
//
// This file is pure logic (no DOM, no network): the caption reader, the panel and the provider call live elsewhere.

/** One speaker's caption block as Meet shows it: the text grows while they speak. */
export interface CaptionBlock {
  id: string;
  speaker: string;
  /** The applicant's own words (Meet labels them "You"). */
  self: boolean;
  text: string;
  /** When the text last changed (ms). */
  changedAt: number;
}

export type LiveHelpMode = "practice" | "real";

/** The line VennMeet posts in the Meet chat before live help starts in a real interview. */
export const DISCLOSURE_LINE =
  "Just so you know: I'm using an AI assistant (VennMeet) that reads the live captions and shows me short notes.";

/** Live help may ask the AI only in practice, or in a real interview once the interviewer has been told. */
export function canSuggest(mode: LiveHelpMode, disclosed: boolean): boolean {
  return mode === "practice" || disclosed;
}

const KEEP_MS = 3 * 60 * 1000; // the AI sees the last three minutes of the conversation
const MIN_WORDS = 4;
const QUIET_AFTER_QUESTION_MS = 1200;
const QUIET_AFTER_STATEMENT_MS = 2200;

/** The conversation so far, as caption blocks in order. */
export class Transcript {
  private blocks: CaptionBlock[] = [];

  /** A caption block appeared or grew. */
  update(id: string, speaker: string, self: boolean, text: string, now: number): void {
    const clean = text.replace(/\s+/g, " ").trim();
    const existing = this.blocks.find((b) => b.id === id);
    if (existing) {
      if (existing.text !== clean) {
        existing.text = clean;
        existing.changedAt = now;
      }
    } else if (clean) {
      this.blocks.push({ id, speaker, self, text: clean, changedAt: now });
    }
    this.blocks = this.blocks.filter((b) => now - b.changedAt <= KEEP_MS);
  }

  recent(): CaptionBlock[] {
    return this.blocks.slice();
  }

  last(): CaptionBlock | undefined {
    return this.blocks[this.blocks.length - 1];
  }
}

/**
 * The interviewer's turn that is ready for cues, if there is one: the latest block is theirs, long enough, and
 * has stopped growing (a short pause after a question mark, a longer one otherwise). `answered` holds the
 * "id:text" of turns already handled, so the same turn is never sent twice.
 */
export function readyTurn(t: Transcript, now: number, answered: ReadonlySet<string>): CaptionBlock | null {
  const last = t.last();
  if (!last || last.self) return null;
  if (last.text.split(" ").length < MIN_WORDS) return null;
  const quiet = now - last.changedAt;
  const needed = /\?\s*$/.test(last.text) ? QUIET_AFTER_QUESTION_MS : QUIET_AFTER_STATEMENT_MS;
  if (quiet < needed) return null;
  if (answered.has(turnKey(last))) return null;
  return last;
}

export function turnKey(b: CaptionBlock): string {
  return `${b.id}:${b.text}`;
}

/** The applicant's stories and notes as plain text for the AI: card titles and lines, nothing else. */
export function storiesText(decks: Deck[]): string {
  const out: string[] = [];
  for (const deck of decks) {
    for (const section of deck.sections) {
      for (const card of section.cards) {
        const body = cardText(card);
        if (body) out.push(body);
      }
    }
  }
  return out.join("\n\n");
}

function cardText(card: Card): string {
  switch (card.kind) {
    case "list":
      return [`## ${card.title}`, ...card.lines.filter((l) => l.replace(/^[^:]{1,24}:\s*/, "").trim()).map((l) => `- ${l}`)].join("\n");
    case "note":
      return card.text.trim() ? `## ${card.title}\n${card.text}` : "";
    case "phrase":
      return card.text;
    case "number":
      return `${card.title}: ${card.value}`;
    case "goal":
      return `## ${card.title}\n${card.want}`;
    default:
      return "";
  }
}

export interface LiveHelpPrompt {
  system: string;
  user: string;
}

export const LIVE_HELP_SYSTEM = [
  "You help a job applicant during a video interview. You see the latest part of the conversation (from live captions, so expect small transcription errors), the applicant's own stories and notes, and the job ad if they gave one.",
  "Write cues the applicant can glance at while answering in their own words. Not a script.",
  "Use only the applicant's own stories, notes and facts. Never invent experience, employers, numbers or qualifications. If none of their material fits, say so and give cues for an honest answer.",
  "Reply in exactly this form, in English:",
  "Story: <title of the applicant's story that fits best, or none>",
  "- <cue, at most 8 words>",
  "- <cue, at most 8 words>",
  "- <cue, at most 8 words>",
  "If the latest words are small talk or not a question, reply with one cue only.",
].join("\n");

export function buildLiveHelpPrompt(turn: CaptionBlock, recent: CaptionBlock[], stories: string, jobAd: string): LiveHelpPrompt {
  const conversation = recent
    .map((b) => `${b.self ? "Applicant" : "Interviewer"}: ${b.text}`)
    .join("\n");
  const user = [
    "<conversation>",
    conversation,
    "</conversation>",
    "",
    `<latest_from_interviewer>${turn.text}</latest_from_interviewer>`,
    "",
    "<my_stories_and_notes>",
    stories || "(none yet)",
    "</my_stories_and_notes>",
    jobAd.trim() ? `\n<job_ad>\n${jobAd.trim()}\n</job_ad>` : "",
  ].join("\n");
  return { system: LIVE_HELP_SYSTEM, user };
}

export interface Cues {
  story: string | null;
  cues: string[];
}

/** Reads the AI's reply, also while it is still streaming in (a half-written last cue is shown as it grows). */
export function parseCues(reply: string): Cues {
  let story: string | null = null;
  const cues: string[] = [];
  for (const raw of reply.split("\n")) {
    const line = raw.trim();
    const s = line.match(/^story:\s*(.*)$/i);
    if (s) {
      const v = s[1].trim();
      story = v && !/^none\.?$/i.test(v) ? v : null;
      continue;
    }
    const c = line.match(/^[-•*]\s*(.+)$/);
    if (c) cues.push(c[1].trim());
  }
  return { story, cues: cues.slice(0, 3) };
}
