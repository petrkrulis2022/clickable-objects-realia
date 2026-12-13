import { TAB_KINDS, validateExerciseSet, type ExerciseSet, type GapItem } from "@vennmeet/exercises";
import { buildMessage, languageCode, type LessonBrief, type Material } from "./brief.js";
import { generateChecked, type Checked, type GenerateOptions } from "./generate.js";
import type { LlmClient } from "./llm.js";
import { EXERCISE_TASK, exerciseSystemPrompt } from "./prompts.js";

// The homework set: the five kinds of tab, as in EXAMPLE_SET. What comes back passes @vennmeet/exercises'
// validator (the same one the relay and the player use) and the studio's own rules on top: all five kinds in
// order, enough items, a wrong word for every word bank, every choice used, and no sentence that is in the
// teacher's text materials word for word.

/** Fewest items in a tab: less isn't practice. */
export const MIN_ITEMS = 4;
/** A sentence this long or longer (in words) that is in the materials is copied, not a coincidence. */
export const COPY_MIN_WORDS = 6;

/** Lower case, straight apostrophes, letters and digits only, single spaces: for comparing sentences. */
export function normalizeForCompare(text: string): string {
  return text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[‘’ʼ`´]/g, "'")
    .replace(/[^\p{L}\p{N}']+/gu, " ")
    .trim();
}

const gapSentence = (item: GapItem) => [item.before, item.answer, item.after].join(" ");

/**
 * Sentences of the set that are in the text materials word for word (after normalising), as problems. PDFs can't be
 * read here; for them the prompt's rule is what holds.
 */
export function copiedFromMaterials(set: ExerciseSet, materials: Material[]): string[] {
  const haystack = ` ${materials.map((m) => (m.kind === "text" ? normalizeForCompare(m.text) : "")).join(" ")} `;
  if (!haystack.trim()) return [];
  const problems: string[] = [];
  const check = (text: string, path: string) => {
    const n = normalizeForCompare(text);
    if (n.split(" ").length >= COPY_MIN_WORDS && haystack.includes(` ${n} `)) {
      problems.push(`${path}: this sentence is in the teacher's materials word for word. Write a new sentence that practises the same language.`);
    }
  };
  set.tabs.forEach((tab, t) => {
    tab.items.forEach((item, i) => {
      const path = `set.tabs[${t}].items[${i}]`;
      if (tab.kind === "translate") {
        const tr = item as { prompt: string; answer: string };
        check(tr.answer, `${path}.answer`);
        check(tr.prompt, `${path}.prompt`);
      } else {
        check(gapSentence(item as GapItem), path);
      }
    });
  });
  return problems;
}

/** The studio's rules for a set it makes, on top of the format's validator. */
export function studioSetProblems(set: ExerciseSet, brief: LessonBrief): string[] {
  const problems: string[] = [];
  const kinds = set.tabs.map((t) => t.kind);
  if (kinds.join() !== TAB_KINDS.join()) {
    problems.push(`set.tabs: must be five tabs of these kinds, in this order: ${TAB_KINDS.join(", ")} (this set has: ${kinds.join(", ")})`);
  }
  set.tabs.forEach((tab, t) => {
    if (tab.items.length < MIN_ITEMS) problems.push(`set.tabs[${t}].items: needs at least ${MIN_ITEMS} items`);
    if (tab.kind === "choose" || tab.kind === "choose-drag") {
      const used = new Set(tab.items.map((i) => i.choice));
      tab.choices.forEach((label, c) => {
        if (!used.has(c)) problems.push(`set.tabs[${t}].choices[${c}]: "${label}" is the right choice for no item; use every choice at least once`);
      });
    }
    if (tab.kind === "choose-drag" || tab.kind === "drag") {
      tab.items.forEach((item, i) => {
        if (!item.distractor) problems.push(`set.tabs[${t}].items[${i}].distractor: needed, so the word bank has a wrong word for this gap`);
        else if (normalizeForCompare(item.distractor) === normalizeForCompare(item.answer)) problems.push(`set.tabs[${t}].items[${i}].distractor: must be a wrong answer, not the answer itself`);
      });
    }
  });
  problems.push(...copiedFromMaterials(set, brief.materials));
  return problems;
}

/** The set with the brief's level and student language (so they are right whatever the AI wrote). */
function withBriefFields(value: unknown, brief: LessonBrief): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const v: Record<string, unknown> = { ...(value as Record<string, unknown>), version: 1, level: brief.level, studentLanguage: brief.studentLanguage };
  const code = languageCode(brief.studentLanguage);
  if (code) v.studentLanguageCode = code;
  else delete v.studentLanguageCode;
  delete v.id;
  return v;
}

/** The whole check: the format's validator, then the studio's rules. */
export function checkStudioSet(value: unknown, brief: LessonBrief): Checked<ExerciseSet> {
  const checked = validateExerciseSet(withBriefFields(value, brief));
  if (!checked.ok) return { ok: false, problems: checked.problems };
  const problems = studioSetProblems(checked.set, brief);
  return problems.length ? { ok: false, problems } : { ok: true, value: checked.set };
}

/** Writes the homework set for a brief. Throws GenerationError when it can't (refusal, too long, problems twice). */
export async function buildExerciseSet(llm: LlmClient, brief: LessonBrief, opts: GenerateOptions = {}): Promise<ExerciseSet> {
  return generateChecked(
    llm,
    { system: exerciseSystemPrompt(brief), messages: [buildMessage(brief, EXERCISE_TASK)], maxTokens: 16_000, effort: "medium" },
    (value) => checkStudioSet(value, brief),
    "the exercise set",
    opts,
  );
}
