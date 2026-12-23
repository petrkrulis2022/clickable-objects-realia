import { CORE_TAB_KINDS, validateExerciseSet, type ExerciseSet, type GapItem, type ReadTab, type TabKind } from "@vennmeet/exercises";
import { buildMessage, languageCode, OWN_PER_TAB, type LessonBrief, type Material } from "./brief.js";
import { generateChecked, type Checked, type GenerateOptions } from "./generate.js";
import type { LlmClient } from "./llm.js";
import { exerciseSystemPrompt, exerciseTask } from "./prompts.js";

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
export function copiedFromMaterials(set: ExerciseSet, materials: Material[], ownSentences?: string[]): string[] {
  const haystack = ` ${materials.map((m) => (m.kind === "text" ? normalizeForCompare(m.text) : "")).join(" ")} `;
  if (!haystack.trim()) return [];
  const problems: string[] = [];
  const own = new Set((ownSentences ?? []).map(normalizeForCompare));
  const isOwn = (text: string) => own.has(normalizeForCompare(text));
  const check = (text: string, path: string) => {
    const n = normalizeForCompare(text);
    if (n.split(" ").length >= COPY_MIN_WORDS && haystack.includes(` ${n} `)) {
      problems.push(`${path}: this sentence is in the teacher's materials word for word. Write a new sentence that practises the same language.`);
    }
  };
  set.tabs.forEach((tab, t) => {
    if (tab.kind === "read") {
      (tab as ReadTab).text.split(/(?<=[.!?])\s+/).forEach((sentence) => check(sentence, `set.tabs[${t}].text`));
    }
    tab.items.forEach((item, i) => {
      const path = `set.tabs[${t}].items[${i}]`;
      if (tab.kind === "translate" || tab.kind === "correct") {
        const tr = item as { prompt: string; answer: string };
        check(tr.answer, `${path}.answer`);
        if (!(tab.kind === "translate" && isOwn(tr.prompt))) check(tr.prompt, `${path}.prompt`);
      } else if (tab.kind === "read") {
        check((item as { question: string }).question, `${path}.question`);
      } else {
        check(gapSentence(item as GapItem), path);
      }
    });
  });
  return problems;
}

/** The studio's rules for a set it makes, on top of the format's validator. */
/** The tabs a set for this brief has, in order: the five usual kinds, the extras asked for, the teacher's sentences. */
export function expectedKinds(brief: LessonBrief): TabKind[] {
  const kinds: TabKind[] = [...CORE_TAB_KINDS];
  if (brief.extras?.includes("read")) kinds.push("read");
  if (brief.extras?.includes("transform")) kinds.push("say");
  if (brief.extras?.includes("correct")) kinds.push("correct");
  const own = brief.ownSentences?.length ?? 0;
  for (let i = 0; i < Math.ceil(own / OWN_PER_TAB); i++) kinds.push("translate");
  return kinds;
}

/** Words as Cambridge counts them in Part 4: a short form ("didn't") is two. */
export const partFourWords = (answer: string) => {
  const words = answer.trim().split(/\s+/).filter(Boolean);
  return words.length + words.filter((w) => /[a-z]'[a-z]/i.test(w)).length;
};

export function studioSetProblems(set: ExerciseSet, brief: LessonBrief): string[] {
  const problems: string[] = [];
  const kinds = set.tabs.map((t) => t.kind);
  const expected = expectedKinds(brief);
  if (kinds.join() !== expected.join()) {
    problems.push(`set.tabs: must be ${expected.length === 5 ? "five" : expected.length} tabs of these kinds, in this order: ${expected.join(", ")} (this set has: ${kinds.join(", ")})`);
  }
  let at = CORE_TAB_KINDS.length;
  const readAt = brief.extras?.includes("read") ? at++ : -1;
  const transformAt = brief.extras?.includes("transform") ? at++ : -1;
  if (brief.extras?.includes("correct")) at++;
  const ownStart = at;
  const own = brief.ownSentences ?? [];
  set.tabs.forEach((tab, t) => {
    const min = t >= ownStart && own.length ? 1 : t === readAt ? 4 : MIN_ITEMS;
    if (tab.items.length < min) problems.push(`set.tabs[${t}].items: needs at least ${min} items`);
    if (t === readAt && tab.kind === "read") {
      const words = tab.text.split(/\s+/).filter(Boolean).length;
      if (words < 100 || words > 400) problems.push(`set.tabs[${t}].text: write 150 to 300 words (this one has ${words})`);
    }
    if (t === transformAt && tab.kind === "say") {
      tab.items.forEach((item, i) => {
        const p = `set.tabs[${t}].items[${i}]`;
        if (!item.before.includes("→")) problems.push(`${p}.before: the first sentence, then " → ", then the start of the second sentence`);
        if (!item.hint || !/^[A-Z][A-Z' -]*$/.test(item.hint)) problems.push(`${p}.hint: the key word, in CAPITALS`);
        else if (!` ${normalizeForCompare(item.answer)} `.includes(` ${normalizeForCompare(item.hint)} `)) problems.push(`${p}.answer: must contain the key word "${item.hint}" unchanged`);
        const n = partFourWords(item.answer);
        if (n < 2 || n > 5) problems.push(`${p}.answer: 2 to 5 words, counting a short form such as "didn't" as two (this one has ${n})`);
      });
    }
    if (tab.kind === "correct") {
      tab.items.forEach((item, i) => {
        if (normalizeForCompare(item.prompt) === normalizeForCompare(item.answer)) problems.push(`set.tabs[${t}].items[${i}]: the prompt must have a mistake; it is the same as the answer`);
      });
    }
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
  // The teacher's own sentences: every one, exactly as written, in order.
  if (own.length) {
    const got = set.tabs.slice(ownStart).flatMap((tab) => (tab.kind === "translate" ? tab.items.map((i) => i.prompt) : []));
    own.forEach((sentence, i) => {
      if (normalizeForCompare(got[i] ?? "") !== normalizeForCompare(sentence)) problems.push(`the teacher's sentence ${i + 1} must be the prompt of item ${i % OWN_PER_TAB} in tab ${ownStart + Math.floor(i / OWN_PER_TAB)}, exactly as written: "${sentence}"`);
    });
  }
  problems.push(...copiedFromMaterials(set, brief.materials, brief.ownSentences));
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
    { system: exerciseSystemPrompt(brief), messages: [buildMessage(brief, exerciseTask(brief))], maxTokens: brief.extras?.length || brief.ownSentences?.length ? 28_000 : 16_000, effort: "medium" },
    (value) => checkStudioSet(value, brief),
    "the exercise set",
    opts,
  );
}
