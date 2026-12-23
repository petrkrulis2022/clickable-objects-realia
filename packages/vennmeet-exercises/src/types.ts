// A homework exercise set: what a teacher makes in the studio (or with VennMeet AI), what the relay stores at
// /ex/<id>, and what the player at vennmeet.dev/x/<id> shows the student. It grew out of single-file lesson pages
// that worked in a real lesson: five kinds of tab, each a list of short items.
//
// Every string is plain text. The player puts it on the page with textContent, never as HTML, and the validator
// refuses anything that looks like markup.

/**
 * The kinds of tab. A studio lesson starts with the first five, in this order (CORE_TAB_KINDS):
 * - `choose`       tick the right choice (e.g. Simple / Continuous); the gap then fills itself.
 * - `choose-drag`  tick the right choice, then drag the right words from a word bank into the gap.
 * - `drag`         drag the right words into the gap; the bank also holds wrong ones (each item's `distractor`).
 * - `say`          no bank: say the missing words aloud, then type them to check, or show the answer.
 * - `translate`    a sentence in the student's own language: say it in English, then check or show it.
 * and these can follow:
 * - `correct`      an English sentence with one mistake: say it right, then check or show it.
 * - `read`         a short text, then questions with two to four options (A, B, C, D): pick the right one.
 * Key word transformations are a `say` tab: the first sentence and "→" in `before`, the key word as the `hint`.
 */
export type TabKind = "choose" | "choose-drag" | "drag" | "say" | "translate" | "correct" | "read";

export const TAB_KINDS: readonly TabKind[] = ["choose", "choose-drag", "drag", "say", "translate", "correct", "read"];

/** The five kinds every studio lesson has, in this order. */
export const CORE_TAB_KINDS: readonly TabKind[] = ["choose", "choose-drag", "drag", "say", "translate"];

/** A sentence with one gap: `before` ___ (`hint`) `after`. */
export interface GapItem {
  /** Text before the gap. */
  before: string;
  /** Text after the gap (may be just "."). */
  after: string;
  /** What goes in the gap, as shown when it is filled or shown. */
  answer: string;
  /** Shown in brackets after the gap, e.g. the base verb "watch". */
  hint?: string;
  /** Other answers that count as right when typed (contractions, case and punctuation never need listing). */
  accept?: string[];
  /** `choose` and `choose-drag`: the index in the tab's `choices` that is right for this sentence. */
  choice?: number;
  /** A wrong answer for the word bank in `choose-drag` and `drag`, e.g. the same verb in the other form. */
  distractor?: string;
  /** A short label shown once the item is done, e.g. "past continuous". */
  tag?: string;
}

/** A sentence in the student's own language, and its English. */
export interface TranslateItem {
  /** The sentence in the student's language. */
  prompt: string;
  /** The English sentence. */
  answer: string;
  /** Other English versions that are also right; shown as "Also right" and accepted when typed. */
  accept?: string[];
  /** A short label shown with the answer, e.g. "past continuous". */
  tag?: string;
}

/** A question about a `read` tab's text. */
export interface ReadItem {
  question: string;
  /** Two to four options, shown as A, B, C, D. */
  options: string[];
  /** The index of the right option. */
  answer: number;
  /** A short label shown once it is answered, e.g. "detail" or "reference". */
  tag?: string;
}

interface TabBase {
  /** The tab's heading, e.g. "Simple or continuous?". */
  title: string;
  /** One or two sentences for the student. The player has a default for each kind. */
  instructions?: string;
}

export interface ChooseTab extends TabBase {
  kind: "choose";
  /** Two or three labels, e.g. ["Simple", "Continuous"]. */
  choices: string[];
  items: GapItem[];
}

export interface ChooseDragTab extends TabBase {
  kind: "choose-drag";
  choices: string[];
  items: GapItem[];
  /** More wrong words for the bank, besides the items' distractors. */
  extraWords?: string[];
}

export interface DragTab extends TabBase {
  kind: "drag";
  items: GapItem[];
  extraWords?: string[];
}

export interface SayTab extends TabBase {
  kind: "say";
  items: GapItem[];
}

export interface TranslateTab extends TabBase {
  kind: "translate";
  items: TranslateItem[];
}

/** Sentences with one mistake each: `prompt` is the wrong sentence, `answer` the right one. */
export interface CorrectTab extends TabBase {
  kind: "correct";
  items: TranslateItem[];
}

export interface ReadTab extends TabBase {
  kind: "read";
  /** The text the questions are about: a few short paragraphs (separated by a blank line). */
  text: string;
  items: ReadItem[];
}

export type ExerciseTab = ChooseTab | ChooseDragTab | DragTab | SayTab | TranslateTab | CorrectTab | ReadTab;

export interface ExerciseSet {
  /** The format's version. Always 1 for now. */
  version?: 1;
  /** The relay sets this when the set is saved (12 characters); a set being made has none. */
  id?: string;
  title: string;
  /** e.g. "B1". */
  level?: string;
  /** e.g. "present · past · future". */
  topic?: string;
  /** A short explanation the student can open with the Rule button. */
  rule?: string;
  /** The student's first language, by name, for `translate` tabs: e.g. "Czech". */
  studentLanguage?: string;
  /** Its language code, e.g. "cs" (so browsers and screen readers read the sentence right). */
  studentLanguageCode?: string;
  tabs: ExerciseTab[];
}

/** Gap kinds: a sentence with one gap (choose, choose-drag, drag, say). */
export type GapTab = ChooseTab | ChooseDragTab | DragTab | SayTab;

export function isGapTab(tab: ExerciseTab): tab is GapTab {
  return tab.kind === "choose" || tab.kind === "choose-drag" || tab.kind === "drag" || tab.kind === "say";
}

/** Whole-sentence kinds: a prompt and the English answer (translate, correct). */
export type SentenceTab = TranslateTab | CorrectTab;

export function isSentenceTab(tab: ExerciseTab): tab is SentenceTab {
  return tab.kind === "translate" || tab.kind === "correct";
}

/** Does this kind of tab have ticks? */
export function hasChoices(tab: ExerciseTab): tab is ChooseTab | ChooseDragTab {
  return tab.kind === "choose" || tab.kind === "choose-drag";
}
