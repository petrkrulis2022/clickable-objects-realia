import { LIVE_HELP as T } from "../copy";
import type { CallKind } from "./call";
import { canSuggest, DISCLOSURE_LINE, parseCues, type LiveHelpMode } from "./liveHelp";

// What the live help panel knows, and what it shows. Pure: liveHelpRun.ts owns the timers, the captions and the
// AI port; liveHelpPanel.ts draws the view.

/**
 * Practice only in a VennMeet interview practice room that someone else (the coach) has joined. Every other call
 * is a real interview: there's no switch to flip, and a room you open alone doesn't count.
 */
export function liveHelpMode(callKind: CallKind | null | undefined, peopleInRoom: number): LiveHelpMode {
  return callKind === "interview" && peopleInRoom >= 2 ? "practice" : "real";
}

export type CaptionsState = "checking" | "on" | "off";
/** not-needed: practice. posted: VennMeet posted the line. confirmed: the applicant sent it and pressed the button. */
export type DisclosureState = "not-needed" | "needed" | "posting" | "manual" | "posted" | "confirmed";

export interface LiveHelpState {
  mode: LiveHelpMode;
  captions: CaptionsState;
  ai: { connected: boolean; label: string };
  disclosure: DisclosureState;
  paused: boolean;
  /** The interviewer's words the cues answer. */
  question: string | null;
  /** The AI's reply so far (it streams in). */
  reply: string;
  streaming: boolean;
  error: string | null;
  /** How many interview-stories decks the applicant has. */
  storyDecks: number;
}

export function initialState(mode: LiveHelpMode, ai: { connected: boolean; label: string }): LiveHelpState {
  return {
    mode,
    captions: "checking",
    ai,
    disclosure: mode === "practice" ? "not-needed" : "needed",
    paused: false,
    question: null,
    reply: "",
    streaming: false,
    error: null,
    storyDecks: 0,
  };
}

export function isDisclosed(s: Pick<LiveHelpState, "disclosure">): boolean {
  return s.disclosure === "posted" || s.disclosure === "confirmed";
}

/** May a question go to the AI now? Every call to the AI goes through this, and so through canSuggest. */
export function mayAsk(s: LiveHelpState): boolean {
  return !s.paused && s.ai.connected && canSuggest(s.mode, isDisclosed(s));
}

/**
 * The disclosure state after the mode is (re)computed. Practice needs none; a real interview needs the line unless
 * it is already in the chat (an earlier start in this tab).
 */
export function disclosureFor(mode: LiveHelpMode, current: DisclosureState): DisclosureState {
  if (current === "posted" || current === "confirmed" || current === "posting" || current === "manual") return current;
  return mode === "practice" ? "not-needed" : "needed";
}

/** The end of a long turn, where the question usually is: whole sentences when they fit, words otherwise. */
export function shortQuestion(text: string, max = 140): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const sentences = t.match(/[^.?!]+[.?!]*\s*/g) ?? [t];
  let tail = "";
  for (let i = sentences.length - 1; i >= 0; i--) {
    const next = sentences[i] + tail;
    if (next.trim().length > max - 1) break;
    tail = next;
  }
  if (!tail.trim()) {
    const words = t.split(" ");
    for (let i = words.length - 1; i >= 0; i--) {
      const next = tail ? `${words[i]} ${tail}` : words[i];
      if (next.length > max - 1) break;
      tail = next;
    }
    if (!tail) tail = t.slice(-(max - 1));
  }
  return `…${tail.trim()}`;
}

function normalizeWords(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** The same block again with only Meet's late corrections (punctuation, capitals): not a new question. */
export function isRepeatTurn(prev: { id: string; text: string } | null, turn: { id: string; text: string }): boolean {
  return !!prev && prev.id === turn.id && normalizeWords(prev.text) === normalizeWords(turn.text);
}

export interface StatusChip {
  text: string;
  ok: boolean;
}

export interface LiveHelpView {
  status: StatusChip[];
  hints: string[];
  /** The disclosure line to send by hand (manual), or the "posting…" note; null when nothing to show. */
  disclosure: null | { line: string; manual: boolean };
  question: string | null;
  story: string | null;
  cues: string[];
  /** What the cue area says when there are no cues. */
  placeholder: string | null;
  error: string | null;
  pauseLabel: string;
}

export function viewOf(s: LiveHelpState): LiveHelpView {
  const disclosed = isDisclosed(s);
  const status: StatusChip[] = [
    { text: s.captions === "on" ? T.captionsOn : s.captions === "off" ? T.captionsOff : T.captionsChecking, ok: s.captions === "on" },
    { text: s.ai.connected ? T.aiOn(s.ai.label) : T.aiOff, ok: s.ai.connected },
    { text: s.mode === "practice" ? T.practice : T.real, ok: true },
  ];
  if (s.mode === "real") status.push({ text: disclosed ? T.told : s.disclosure === "posting" ? T.posting : T.notTold, ok: disclosed });

  const hints: string[] = [];
  if (s.captions === "off") hints.push(T.captionsHint);
  if (!s.ai.connected) hints.push(T.aiHint);
  if (s.storyDecks === 0) hints.push(T.noStoriesHint);

  const gated = !canSuggest(s.mode, disclosed);
  const disclosure = s.mode === "real" && s.disclosure === "manual" ? { line: DISCLOSURE_LINE, manual: true } : null;

  const parsed = parseCues(s.reply);
  const showAnswer = !gated && !!s.question;
  const cues = showAnswer ? parsed.cues : [];
  let placeholder: string | null = null;
  if (gated) placeholder = T.waitingForChat;
  else if (s.paused) placeholder = T.paused;
  else if (!s.question) placeholder = T.listening;
  else if (!cues.length) placeholder = s.streaming ? T.thinking : s.error ? null : T.noCues;

  return {
    status,
    hints,
    disclosure,
    question: showAnswer ? shortQuestion(s.question!) : null,
    story: showAnswer && parsed.story ? T.yourStory(parsed.story) : null,
    cues,
    placeholder,
    error: s.error,
    pauseLabel: s.paused ? T.resume : T.pause,
  };
}
