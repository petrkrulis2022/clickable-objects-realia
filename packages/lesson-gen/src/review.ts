// The second check. After the AI writes the homework, a second, independent pass reads every sentence again and
// finds what a format check can't: a sentence with two right answers, a wrong word in the bank that is in fact
// right, a translation whose natural English is something else, an answer that is simply wrong. It doesn't rewrite
// the set: it sends small fixes (one field of one item), and each is used only if the set still passes every check
// with it. Automatic checks (lintExerciseSet) run first and are given to the reviewer too. If the second check
// can't run (a refusal, no connection), the set stays as it was and the teacher is told: it never blocks a lesson.
import { validateExerciseSet, type ExerciseSet, type ExerciseTab, type GapItem } from "@vennmeet/exercises";
import type { LessonBrief } from "./brief.js";
import { studioSetProblems, normalizeForCompare } from "./exerciseSet.js";
import type { GenerateOptions } from "./generate.js";
import { extractJson } from "./json.js";
import type { LlmClient } from "./llm.js";

export const MAX_FIXES = 60;
const MAX_WHY = 240;

/** One fix: a field of an item (or a tab's extra words), with a short reason for the teacher. */
export interface ReviewFix {
  tab: number;
  item?: number;
  field: string;
  value: unknown;
  why: string;
}

export interface ReviewResult {
  /** The set with the fixes that passed every check. */
  set: ExerciseSet;
  applied: ReviewFix[];
  /** Fixes that couldn't be used (the set wouldn't pass with them), and why. */
  skipped: { fix: ReviewFix; reason: string }[];
  /** What the automatic checks still find after the fixes: for the teacher to look at. */
  remaining: string[];
  /** Set when the second check couldn't run at all. */
  error?: string;
}

const where = (t: number, i?: number) => (i === undefined ? `tab ${t}` : `tab ${t}, item ${i}`);
const bankKinds = new Set(["choose-drag", "drag"]);

/**
 * Problems a program can find. A word in a bank (a distractor, an extra word) that is another item's answer: in the
 * lesson it would be right in one gap and "wrong" in another. The same sentence twice.
 */
export function lintExerciseSet(set: ExerciseSet): string[] {
  const problems: string[] = [];
  const seen = new Map<string, string>();
  set.tabs.forEach((tab, t) => {
    if (bankKinds.has(tab.kind)) {
      const items = tab.items as GapItem[];
      const answers = items.map((it) => normalizeForCompare(it.answer));
      items.forEach((it, i) => {
        if (!it.distractor) return;
        const d = normalizeForCompare(it.distractor);
        const j = answers.findIndex((a, k) => a === d && k !== i);
        if (j >= 0) problems.push(`${where(t, i)}: the distractor "${it.distractor}" is the answer to item ${j} of the same tab, so the word bank has it twice`);
      });
      for (const x of (tab as { extraWords?: string[] }).extraWords ?? []) {
        const j = answers.indexOf(normalizeForCompare(x));
        if (j >= 0) problems.push(`${where(t)}: the extra word "${x}" is the answer to item ${j}, so it isn't a wrong word`);
      }
    }
    tab.items.forEach((it, i) => {
      const text = normalizeForCompare(
        tab.kind === "translate" || tab.kind === "correct" ? (it as { prompt: string }).prompt : tab.kind === "read" ? (it as { question: string }).question : [(it as GapItem).before, (it as GapItem).answer, (it as GapItem).after].join(" "),
      );
      const before = seen.get(text);
      if (before) problems.push(`${where(t, i)}: the same sentence as ${before}`);
      else seen.set(text, where(t, i));
    });
  });
  return problems;
}

/** The set as numbered lines, so the reviewer can point at "tab 2, item 4" without counting. */
export function setForReview(set: ExerciseSet): string {
  const out: string[] = [`Title: ${set.title}`, `Rule: ${set.rule ?? ""}`, ""];
  set.tabs.forEach((tab, t) => {
    const choices = "choices" in tab ? ` · choices: ${tab.choices.map((c, k) => `${k} = ${c}`).join(", ")}` : "";
    out.push(`TAB ${t} · kind "${tab.kind}" · "${tab.title}"${choices}`);
    if (bankKinds.has(tab.kind)) {
      const extra = (tab as { extraWords?: string[] }).extraWords ?? [];
      out.push(`  word bank = every answer and distractor below${extra.length ? `, plus extra words: ${extra.map((x) => `"${x}"`).join(", ")}` : ""}`);
    }
    if (tab.kind === "read") out.push(`  text:\n${tab.text.split("\n").map((l) => `    ${l}`).join("\n")}`);
    tab.items.forEach((raw, i) => {
      if (tab.kind === "read") {
        const it = raw as { question: string; options: string[]; answer: number };
        out.push(`  item ${i}: ${it.question}`, ...it.options.map((o, k) => `           option ${k}${k === it.answer ? " (RIGHT)" : ""}: ${o}`));
      } else if (tab.kind === "translate" || tab.kind === "correct") {
        const it = raw as { prompt: string; answer: string; accept?: string[] };
        out.push(`  item ${i}: prompt: ${it.prompt}`, `           answer: ${it.answer}${it.accept?.length ? ` · accept: ${it.accept.join(" | ")}` : ""}`);
      } else {
        const it = raw as GapItem;
        const extras = [it.hint ? `hint "${it.hint}"` : "", it.choice !== undefined ? `choice ${it.choice}` : "", it.distractor ? `distractor "${it.distractor}"` : "", it.accept?.length ? `accept: ${it.accept.join(" | ")}` : ""].filter(Boolean).join(" · ");
        out.push(`  item ${i}: ${it.before} [${it.answer}] ${it.after}${extras ? `  (${extras})` : ""}`);
      }
    });
    out.push("");
  });
  return out.join("\n");
}

export function reviewSystemPrompt(brief: LessonBrief): string {
  const lang = brief.notesLanguage === "cs" ? "Czech" : "English";
  return `You are the second, independent checker of homework that another AI wrote for an English teacher. The student is ${brief.level}, and their first language is ${brief.studentLanguage}. The homework is self-checking: the page marks the student's answer right or wrong, so an item with two right answers, or a "wrong" word that is in fact right, teaches the student something false.

Find ONLY real problems:
1. The answer is wrong, or the English is unnatural.
2. The item is ambiguous: given the sentence, another answer or another choice is just as right (for example, no time word, so two tenses or two conditionals fit; a hint that allows another form).
3. In a tab with a word bank, a distractor, an extra word or another item's answer ALSO fits a gap correctly.
4. "translate": the natural ${brief.studentLanguage} → English translation is different from the answer (for example the ${brief.studentLanguage} has no time word, so another tense fits), or the ${brief.studentLanguage} is wrong or unnatural.
5. "read": the right option must be clearly right according to the text, and every other option clearly wrong. "correct": the prompt must have exactly one mistake, and the answer must fix it and nothing else. A "say" tab titled "Key word transformations": the answer must be 2 to 5 words that include the key word (the hint) unchanged, and the second sentence must mean the same as the first.
6. "accept" lists that miss a correct version a ${brief.level} student would very likely type. Contractions are expanded automatically when answers are compared, so don't add versions that differ only in 'd, 'll, n't, 's, 're, 've.

Fix each problem with the smallest change, preferring to change the sentence around the gap (before, after, hint, prompt) or the wrong word, not the answer. Keep the same grammar point and the same answer where you can: when an item is ambiguous about time, add a time word (yesterday, now, tomorrow, last week; in the prompt, the same in ${brief.studentLanguage}) rather than changing the tense of the answer.

Answer with one JSON object and nothing else:
{ "fixes": [ { "tab": <tab number>, "item": <item number, or leave it out for a tab's extraWords>, "field": <one of "before", "after", "answer", "hint", "distractor", "accept", "choice", "prompt", "extraWords", "question", "options", "text">, "value": <the new value: text; for "accept", "extraWords" and "options" the complete new list; for "choice", and for "answer" in a "read" tab, a number>, "why": <one short sentence for the teacher, in ${lang}> } ] }
If everything is right, answer { "fixes": [] }. Don't send fixes for things that are fine.`;
}

function checkFix(raw: unknown): ReviewFix | string {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "not an object";
  const f = raw as Record<string, unknown>;
  if (!Number.isInteger(f.tab)) return "no tab number";
  if (f.item !== undefined && !Number.isInteger(f.item)) return "the item isn't a number";
  if (typeof f.field !== "string") return "no field";
  const why = typeof f.why === "string" ? f.why.replace(/\s+/g, " ").trim().slice(0, MAX_WHY) : "";
  return { tab: f.tab as number, ...(f.item !== undefined ? { item: f.item as number } : {}), field: f.field, value: f.value, why };
}

const GAP_FIELDS = new Set(["before", "after", "answer", "hint", "distractor", "accept", "choice"]);
const TRANSLATE_FIELDS = new Set(["prompt", "answer", "accept"]);
const READ_FIELDS = new Set(["question", "options", "answer"]);

/** The set with one fix applied, or why it can't be. Checked again only by the caller. */
export function applyFix(set: ExerciseSet, fix: ReviewFix): ExerciseSet | string {
  const next = structuredClone(set);
  const tab = next.tabs[fix.tab] as ExerciseTab | undefined;
  if (!tab) return `there is no ${where(fix.tab)}`;
  const strings = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === "string");
  if (fix.field === "extraWords") {
    if (!bankKinds.has(tab.kind)) return `${where(fix.tab)} has no word bank`;
    if (!strings(fix.value)) return "extraWords must be a list of words";
    (tab as { extraWords?: string[] }).extraWords = fix.value as string[];
    return next;
  }
  if (fix.field === "text") {
    if (tab.kind !== "read") return `${where(fix.tab)} has no text`;
    if (typeof fix.value !== "string" || !fix.value.trim()) return "text must be text";
    tab.text = fix.value;
    return next;
  }
  if (fix.item === undefined) return "an item is needed";
  const item = tab.items[fix.item] as unknown as Record<string, unknown> | undefined;
  if (!item) return `there is no ${where(fix.tab, fix.item)}`;
  const allowed = tab.kind === "translate" || tab.kind === "correct" ? TRANSLATE_FIELDS : tab.kind === "read" ? READ_FIELDS : GAP_FIELDS;
  if (!allowed.has(fix.field)) return `"${fix.field}" can't be changed in a ${tab.kind} tab`;
  if (tab.kind === "read") {
    if (fix.field === "options") {
      if (!strings(fix.value)) return "options must be a list";
      item.options = fix.value;
    } else if (fix.field === "answer") {
      if (!Number.isInteger(fix.value)) return "a read answer is the number of the right option";
      item.answer = fix.value;
    } else {
      if (typeof fix.value !== "string" || !fix.value.trim()) return "question must be text";
      item.question = fix.value;
    }
    return next;
  }
  if (fix.field === "accept") {
    if (!strings(fix.value)) return "accept must be a list of sentences";
    if ((fix.value as string[]).length) item.accept = fix.value;
    else delete item.accept;
  } else if (fix.field === "choice") {
    if (!("choices" in tab)) return "this tab has no choices";
    if (!Number.isInteger(fix.value)) return "choice must be a number";
    item.choice = fix.value;
  } else {
    if (typeof fix.value !== "string") return `${fix.field} must be text`;
    if (fix.value.trim()) item[fix.field] = fix.value;
    else if (fix.field === "before" || fix.field === "after") item[fix.field] = "";
    else if (fix.field === "hint" || fix.field === "distractor") delete item[fix.field];
    else return `${fix.field} can't be empty`;
  }
  return next;
}

/** Every check a built set must pass: the format's validator and the studio's rules. */
function stillGood(set: ExerciseSet, brief: LessonBrief): string | null {
  const v = validateExerciseSet(set);
  if (!v.ok) return v.problems[0] ?? "doesn't pass the format";
  const p = studioSetProblems(v.set, brief);
  return p.length ? p[0] : null;
}

/** The second check. Never throws for the AI's sake: a failed check comes back as `error`, the set unchanged. */
export async function reviewExerciseSet(llm: LlmClient, brief: LessonBrief, set: ExerciseSet, opts: GenerateOptions = {}): Promise<ReviewResult> {
  const found = lintExerciseSet(set);
  const message = [
    "Check this homework set. Every item is numbered (tabs and items count from 0). In an item, the answer is [in square brackets].",
    found.length ? `\nThe automatic checks already found these problems; fix them too:\n${found.map((p) => `- ${p}`).join("\n")}` : "",
    "\n" + setForReview(set),
  ].join("\n");
  let reply;
  try {
    opts.onProgress?.({ stage: "asking", attempt: 1 });
    reply = await llm.chat({
      system: reviewSystemPrompt(brief),
      messages: [{ role: "user", text: message }],
      maxTokens: 8000,
      effort: "medium",
      signal: opts.signal,
      onText: (_d, soFar) => opts.onProgress?.({ stage: "writing", attempt: 1, chars: soFar.length }),
    });
  } catch (err) {
    if (opts.signal?.aborted) throw err;
    return { set, applied: [], skipped: [], remaining: found, error: err instanceof Error ? err.message : String(err) };
  }
  opts.onProgress?.({ stage: "checking", attempt: 1 });
  if (reply.stopped !== "end") return { set, applied: [], skipped: [], remaining: found, error: reply.stopped === "refusal" ? "the AI declined" : "the answer was cut off" };
  const parsed = extractJson(reply.text);
  const list = parsed.ok && parsed.value && typeof parsed.value === "object" ? (parsed.value as { fixes?: unknown }).fixes : undefined;
  if (!Array.isArray(list)) return { set, applied: [], skipped: [], remaining: found, error: parsed.ok ? "the answer had no list of fixes" : parsed.problem };

  let current = set;
  const applied: ReviewFix[] = [];
  const skipped: { fix: ReviewFix; reason: string }[] = [];
  for (const raw of list.slice(0, MAX_FIXES)) {
    const fix = checkFix(raw);
    if (typeof fix === "string") continue;
    const next = applyFix(current, fix);
    if (typeof next === "string") {
      skipped.push({ fix, reason: next });
      continue;
    }
    const problem = stillGood(next, brief);
    if (problem) {
      skipped.push({ fix, reason: problem });
      continue;
    }
    current = next;
    applied.push(fix);
  }
  opts.onProgress?.({ stage: "done", attempt: 1 });
  return { set: current, applied, skipped, remaining: lintExerciseSet(current) };
}
