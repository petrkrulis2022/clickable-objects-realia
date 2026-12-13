// A homework exercise set: what a teacher makes in the studio (or with VennMeet AI), what the relay stores at
// /ex/<id>, and what the player at vennmeet.dev/x/<id> shows the student. It grew out of single-file lesson pages
// that worked in a real lesson: five kinds of tab, each a list of short items.
//
// Every string is plain text. The player puts it on the page with textContent, never as HTML, and the validator
// refuses anything that looks like markup.

/**
 * The five kinds of tab:
 * - `choose`       tick the right choice (e.g. Simple / Continuous); the gap then fills itself.
 * - `choose-drag`  tick the right choice, then drag the right words from a word bank into the gap.
 * - `drag`         drag the right words into the gap; the bank also holds wrong ones (each item's `distractor`).
 * - `say`          no bank: say the missing words aloud, then type them to check, or show the answer.
 * - `translate`    a sentence in the student's own language: say it in English, then check or show it.
 */
export type TabKind = "choose" | "choose-drag" | "drag" | "say" | "translate";

export const TAB_KINDS: readonly TabKind[] = ["choose", "choose-drag", "drag", "say", "translate"];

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

export type ExerciseTab = ChooseTab | ChooseDragTab | DragTab | SayTab | TranslateTab;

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

/** Gap kinds: every kind except `translate`. */
export type GapTab = ChooseTab | ChooseDragTab | DragTab | SayTab;

export function isGapTab(tab: ExerciseTab): tab is GapTab {
  return tab.kind !== "translate";
}

/** Does this kind of tab have ticks? */
export function hasChoices(tab: ExerciseTab): tab is ChooseTab | ChooseDragTab {
  return tab.kind === "choose" || tab.kind === "choose-drag";
}
