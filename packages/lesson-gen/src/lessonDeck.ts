import { checkDeck, DECK_LIMITS, DeckImportError, type Card, type Deck } from "@vennmeet/shared";
import type { ExerciseSet, ExerciseTab, GapItem, TranslateItem } from "@vennmeet/exercises";
import { buildMessage, type LessonBrief, type NotesLanguage } from "./brief.js";
import { generateChecked, type Checked, type GenerateOptions } from "./generate.js";
import type { LlmClient } from "./llm.js";
import { minutesTolerance, PLAN_TASK, planSystemPrompt } from "./prompts.js";

// The teacher's private Venn deck for the lesson. The AI writes a small plan (steps, minutes, what to say, the
// closing "own sentences" part); this module checks it strictly and turns it into the deck. The answer keys are
// not the AI's: they come from the exercise set itself, so they always match the exercises. The finished deck then
// passes the same validator as a deck imported in the extension (@vennmeet/shared checkDeck, with its size limits).
//
// The deck, in the narrative conventions of the extension's panel (apps/vennmeet/src/content/narrative.ts):
//   "Plan": the aim, and a checklist of the steps with their minutes ("Warm-up · 5 min")
//   one section per step: a note with what to say (quoted text is said aloud), the tab's key (after →), and
//   optionally what mistakes to listen for
//   "Your own sentences": how to run it, and the prompts with an example answer after →

/** The deck's template id: how the studio and the extension recognise a lesson deck from the studio. */
export const LESSON_TEMPLATE = "studio-lesson";

export interface PlanStep {
  title: string;
  minutes: number;
  /** 0, or the exercise tab (from 1) this step works through. */
  tab: number;
  say: string;
  watch?: string;
}

export interface LessonPlan {
  title: string;
  aim: string;
  steps: PlanStep[];
  ownSentences: { minutes: number; say: string; prompts: { ask: string; example: string }[] };
}

export const PLAN_LIMITS = {
  title: 80,
  aim: 300,
  steps: { min: 3, max: 10 },
  stepTitle: 32,
  minutes: 60,
  say: 1500,
  watch: 300,
  prompts: { min: 4, max: 8 },
  prompt: 200,
} as const;

/** The deck's own words, in the language of the teacher's notes. */
export const DECK_LABELS: Record<NotesLanguage, { plan: string; aim: string; steps: string; say: string; key: string; watch: string; own: string; prompts: string; homework: string }> = {
  cs: { plan: "Plán", aim: "Cíl hodiny", steps: "Kroky", say: "Co říct", key: "Klíč", watch: "Pozor na", own: "Vlastní věty", prompts: "Otázky", homework: "Domácí úkol" },
  en: { plan: "Plan", aim: "Aim", steps: "Steps", say: "What to say", key: "Key", watch: "Watch for", own: "Your own sentences", prompts: "Prompts", homework: "Homework" },
};

/** "Warm-up · 5 min": a step as the plan's checklist shows it (lessonOutline reads it back). */
export const stepLine = (title: string, minutes: number) => `${title} · ${minutes} min`;

// ---------- checking the AI's plan ----------

const MARKUP_RE = /[<>]/;
const CONTROL_RE = /[\u0000-\u0009\u000b-\u001f\u007f]/;

class PlanChecker {
  problems: string[] = [];
  problem(path: string, message: string) {
    if (this.problems.length < 40) this.problems.push(`${path}: ${message}`);
  }
  isObject(v: unknown, path: string): v is Record<string, unknown> {
    if (v && typeof v === "object" && !Array.isArray(v)) return true;
    this.problem(path, "must be an object");
    return false;
  }
  onlyKeys(obj: Record<string, unknown>, keys: string[], path: string) {
    for (const k of Object.keys(obj)) if (!keys.includes(k)) this.problem(path, `unknown field "${k}"`);
  }
  text(v: unknown, path: string, max: number, opts: { multiline?: boolean } = {}): string {
    if (typeof v !== "string" || !v.trim()) {
      this.problem(path, "must be text");
      return "";
    }
    const s = v.replace(/\r\n?/g, "\n").trim();
    if (s.length > max) this.problem(path, `must be at most ${max} characters (it has ${s.length})`);
    else if (MARKUP_RE.test(s)) this.problem(path, "must be plain text: no < or >");
    else if (CONTROL_RE.test(s) || (!opts.multiline && s.includes("\n"))) this.problem(path, "must be one line, without special characters");
    return s;
  }
  int(v: unknown, path: string, min: number, max: number): number {
    if (!Number.isInteger(v) || (v as number) < min || (v as number) > max) {
      this.problem(path, `must be a whole number from ${min} to ${max}`);
      return min;
    }
    return v as number;
  }
  /** What the teacher says: quoted sentences, quotes in pairs, no answer arrows. */
  say(v: unknown, path: string): string {
    const s = this.text(v, path, PLAN_LIMITS.say, { multiline: true });
    if (!s) return s;
    if (!quotesBalance(s)) this.problem(path, 'its "double quotes" must come in pairs');
    else if (!/["“][^"”]+["”]/.test(s)) this.problem(path, 'must put what the teacher says aloud in "double quotes"');
    if (s.includes("→")) this.problem(path, "must not contain →: VennMeet adds the answer keys itself");
    return s;
  }
}

/** Straight quotes in pairs, curly quotes opened before they close: the panel colours a card only if this holds. */
export function quotesBalance(text: string): boolean {
  let straight = 0;
  let curly = 0;
  for (const ch of text) {
    if (ch === '"') straight++;
    else if (ch === "“") {
      if (curly) return false;
      curly++;
    } else if (ch === "”") {
      if (!curly) return false;
      curly--;
    }
  }
  return straight % 2 === 0 && curly === 0;
}

/** Checks the AI's plan against the format, the exercise set (which tabs exist) and the brief (the minutes). */
export function validateLessonPlan(value: unknown, set: ExerciseSet, brief: Pick<LessonBrief, "minutes">): Checked<LessonPlan> {
  const c = new PlanChecker();
  if (!c.isObject(value, "plan")) return { ok: false, problems: c.problems };
  c.onlyKeys(value, ["title", "aim", "steps", "ownSentences"], "plan");
  const plan: LessonPlan = { title: c.text(value.title, "plan.title", PLAN_LIMITS.title), aim: c.text(value.aim, "plan.aim", PLAN_LIMITS.aim), steps: [], ownSentences: { minutes: 0, say: "", prompts: [] } };

  const steps = Array.isArray(value.steps) ? value.steps : null;
  if (!steps || steps.length < PLAN_LIMITS.steps.min || steps.length > PLAN_LIMITS.steps.max) {
    c.problem("plan.steps", `must be a list of ${PLAN_LIMITS.steps.min} to ${PLAN_LIMITS.steps.max} steps`);
  }
  const tabsUsed = new Map<number, number>();
  (steps ?? []).slice(0, PLAN_LIMITS.steps.max).forEach((raw, i) => {
    const path = `plan.steps[${i}]`;
    if (!c.isObject(raw, path)) return;
    c.onlyKeys(raw, ["title", "minutes", "tab", "say", "watch"], path);
    const step: PlanStep = {
      title: c.text(raw.title, `${path}.title`, PLAN_LIMITS.stepTitle),
      minutes: c.int(raw.minutes, `${path}.minutes`, 1, PLAN_LIMITS.minutes),
      tab: raw.tab === undefined || raw.tab === null ? 0 : c.int(raw.tab, `${path}.tab`, 0, set.tabs.length),
      say: c.say(raw.say, `${path}.say`),
    };
    if (raw.watch !== undefined && raw.watch !== "") step.watch = c.text(raw.watch, `${path}.watch`, PLAN_LIMITS.watch, { multiline: true });
    if (step.tab) {
      if (tabsUsed.has(step.tab)) c.problem(`${path}.tab`, `tab ${step.tab} is already used by step ${tabsUsed.get(step.tab)! + 1}; use each tab at most once`);
      tabsUsed.set(step.tab, i);
    }
    plan.steps.push(step);
  });
  if (set.tabs.length && steps && !tabsUsed.size) c.problem("plan.steps", "no step works through an exercise tab; set \"tab\" on the steps that do");

  const own = value.ownSentences;
  if (c.isObject(own, "plan.ownSentences")) {
    c.onlyKeys(own, ["minutes", "say", "prompts"], "plan.ownSentences");
    plan.ownSentences.minutes = c.int(own.minutes, "plan.ownSentences.minutes", 1, PLAN_LIMITS.minutes);
    plan.ownSentences.say = c.say(own.say, "plan.ownSentences.say");
    const prompts = Array.isArray(own.prompts) ? own.prompts : null;
    if (!prompts || prompts.length < PLAN_LIMITS.prompts.min || prompts.length > PLAN_LIMITS.prompts.max) {
      c.problem("plan.ownSentences.prompts", `must be a list of ${PLAN_LIMITS.prompts.min} to ${PLAN_LIMITS.prompts.max} prompts`);
    }
    (prompts ?? []).slice(0, PLAN_LIMITS.prompts.max).forEach((raw, i) => {
      const path = `plan.ownSentences.prompts[${i}]`;
      if (!c.isObject(raw, path)) return;
      c.onlyKeys(raw, ["ask", "example"], path);
      const ask = c.text(raw.ask, `${path}.ask`, PLAN_LIMITS.prompt);
      const example = c.text(raw.example, `${path}.example`, PLAN_LIMITS.prompt);
      if (ask.includes("→") || example.includes("→")) c.problem(path, "must not contain →");
      plan.ownSentences.prompts.push({ ask, example });
    });
  }

  if (!c.problems.length) {
    const total = plan.steps.reduce((sum, s) => sum + s.minutes, 0) + plan.ownSentences.minutes;
    const tolerance = minutesTolerance(brief.minutes);
    if (Math.abs(total - brief.minutes) > tolerance) {
      c.problem("plan", `the minutes add up to ${total}, but the lesson is ${brief.minutes} minutes (give or take ${tolerance}); change the steps' minutes`);
    }
  }
  return c.problems.length ? { ok: false, problems: c.problems } : { ok: true, value: plan };
}

// ---------- the deck ----------

/** The last words before a gap, so the teacher finds the sentence: "…last night I ___". */
function cue(item: GapItem): string {
  const words = item.before.trim().split(/\s+/).filter(Boolean);
  const tail = words.slice(-3).join(" ");
  return `${words.length > 3 ? "…" : ""}${tail}${tail ? " " : ""}___`;
}

/** One tab's answer key, one line per item, the answer after →. */
export function tabKey(tab: ExerciseTab): string[] {
  if (tab.kind === "translate") return tab.items.map((item: TranslateItem, i) => `${i + 1}. → ${item.answer}`);
  if (tab.kind === "correct") return tab.items.map((item: TranslateItem, i) => `${i + 1}. ${item.prompt} → ${item.answer}`);
  if (tab.kind === "read") return tab.items.map((item, i) => `${i + 1}. ${item.question} → ${"ABCD"[item.answer]}: ${item.options[item.answer]}`);
  return tab.items.map((item, i) => {
    const label = (tab.kind === "choose" || tab.kind === "choose-drag") && item.choice !== undefined ? `${tab.choices[item.choice]}: ` : "";
    return `${i + 1}. ${cue(item)} → ${label}${item.answer}`;
  });
}

/** The deck's name: the student's name first, so the teacher finds the lesson in the extension's list. */
export function lessonDeckName(title: string, studentName?: string): string {
  return studentName?.trim() ? `${studentName.trim()} · ${title}` : title;
}

/** A card before it has an id (Omit that keeps each kind of card apart). */
type WithoutId<T> = T extends unknown ? Omit<T, "id"> : never;
type DraftCard = WithoutId<Card>;

/** Turns a checked plan into the deck (not yet given ids: checkDeck does that). */
export function planToDeckDraft(plan: LessonPlan, set: ExerciseSet, brief: Pick<LessonBrief, "notesLanguage" | "studentName">): unknown {
  const L = DECK_LABELS[brief.notesLanguage];
  const total = plan.steps.reduce((sum, s) => sum + s.minutes, 0) + plan.ownSentences.minutes;
  const sections: { title: string; cards: DraftCard[] }[] = [
    {
      title: L.plan,
      cards: [
        { kind: "goal", title: L.aim, want: plan.aim },
        { kind: "checklist", title: `${L.steps} · ${total} min`, items: [...plan.steps.map((s) => ({ text: stepLine(s.title, s.minutes), done: false })), { text: stepLine(L.own, plan.ownSentences.minutes), done: false }] },
      ],
    },
  ];
  for (const step of plan.steps) {
    const cards: DraftCard[] = [{ kind: "note", title: `${L.say} · ${step.minutes} min`, text: step.say }];
    const tab = step.tab ? set.tabs[step.tab - 1] : undefined;
    if (tab) cards.push({ kind: "list", title: `${L.key} · ${step.tab}. ${tab.title}`, lines: tabKey(tab) });
    if (step.watch) cards.push({ kind: "note", title: L.watch, text: step.watch });
    sections.push({ title: step.title, cards });
  }
  sections.push({
    title: L.own,
    cards: [
      { kind: "note", title: `${L.say} · ${plan.ownSentences.minutes} min`, text: plan.ownSentences.say },
      { kind: "list", title: L.prompts, lines: plan.ownSentences.prompts.map((p) => `"${p.ask}" → ${p.example}`) },
    ],
  });
  return { name: lessonDeckName(plan.title, brief.studentName), template: LESSON_TEMPLATE, visibility: "private", sections };
}

/** The plan as a finished deck, through the shared validator (fresh ids, size limits). */
export function planToDeck(plan: LessonPlan, set: ExerciseSet, brief: Pick<LessonBrief, "notesLanguage" | "studentName">, newId?: () => string): Deck {
  return checkDeck(planToDeckDraft(plan, set, brief), { limits: DECK_LIMITS, newId });
}

/** Adds the homework link to the deck's last section (a copy; the deck passed in is left as it is). */
export function withHomeworkLink(deck: Deck, link: string, notesLanguage: NotesLanguage, newId?: () => string): Deck {
  const L = DECK_LABELS[notesLanguage];
  const copy = structuredClone(deck);
  const last = copy.sections[copy.sections.length - 1];
  last.cards = last.cards.filter((c) => !(c.kind === "note" && c.title === L.homework));
  last.cards.push({ id: (newId ?? (() => crypto.randomUUID()))(), kind: "note", title: L.homework, text: link });
  return copy;
}

/**
 * A plan whose minutes are a little off (more tabs tempt the AI to fill more time) is fitted to the lesson: every
 * step's minutes are scaled in proportion and rounded (at least 1), and the rounding is settled on the longest step.
 * Way off (under 70% or over 140% of the lesson) is left for the check to send back. Raw JSON in, a copy out.
 */
export function fitPlanMinutes(value: unknown, minutes: number): unknown {
  const v = value as { steps?: { minutes?: unknown }[]; ownSentences?: { minutes?: unknown } } | null;
  if (!v || !Array.isArray(v.steps) || !v.ownSentences) return value;
  const parts = [...v.steps.map((st) => st?.minutes), v.ownSentences.minutes];
  if (!parts.every((m) => typeof m === "number" && Number.isInteger(m) && m > 0)) return value;
  const total = (parts as number[]).reduce((a, b) => a + b, 0);
  if (Math.abs(total - minutes) <= minutesTolerance(minutes) || total < minutes * 0.7 || total > minutes * 1.4) return value;
  const scaled = (parts as number[]).map((m) => Math.max(1, Math.round((m * minutes) / total)));
  const diff = minutes - scaled.reduce((a, b) => a + b, 0);
  const longest = scaled.indexOf(Math.max(...scaled));
  scaled[longest] = Math.max(1, scaled[longest] + diff);
  const copy = structuredClone(v) as { steps: { minutes: number }[]; ownSentences: { minutes: number } };
  copy.steps.forEach((st, i) => (st.minutes = scaled[i]));
  copy.ownSentences.minutes = scaled[scaled.length - 1];
  return copy;
}

/** Writes the teacher's deck for a brief and its (checked) exercise set. Throws GenerationError when it can't. */
export async function buildLessonDeck(llm: LlmClient, brief: LessonBrief, set: ExerciseSet, opts: GenerateOptions & { newId?: () => string } = {}): Promise<Deck> {
  return generateChecked(
    llm,
    { system: planSystemPrompt(brief, set), messages: [buildMessage(brief, PLAN_TASK)], maxTokens: 12_000, effort: "medium" },
    (value): Checked<Deck> => {
      const plan = validateLessonPlan(fitPlanMinutes(value, brief.minutes), set, brief);
      if (!plan.ok) return plan;
      try {
        return { ok: true, value: planToDeck(plan.value, set, brief, opts.newId) };
      } catch (err) {
        if (err instanceof DeckImportError) return { ok: false, problems: [`plan: the notes are too large for a deck (${err.message}); make them shorter`] };
        throw err;
      }
    },
    "the teacher's notes",
    opts,
  );
}
