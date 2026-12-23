// Explanation slides for a homework link: what the Slides button shows before the exercises. The AI writes their
// content as JSON in four layouts; the studio draws them as 1920 × 1080 pictures (apps/vennmeet-studio
// src/slideCanvas.ts). Plain text only; *stars* mark the words to highlight. Limits keep every slide readable on a
// shared screen: a slide with too much on it comes back to the AI to shorten.
import type { ExerciseSet } from "@vennmeet/exercises";
import { generateChecked, type Checked, type GenerateOptions } from "./generate.js";
import type { LlmClient } from "./llm.js";

export type ExplainSlide =
  /** A rule: a few points, one idea each. */
  | { layout: "rule"; kicker: string; title: string; lead?: string; points: string[] }
  /** Two or three cards side by side: forms or meanings to compare. */
  | { layout: "compare"; kicker: string; title: string; cards: { heading: string; sub?: string; lines: string[] }[]; note?: string }
  /** A table: forms, meanings, examples. */
  | { layout: "table"; kicker: string; title: string; head: string[]; rows: string[][]; note?: string }
  /** Typical mistakes and the right version. */
  | { layout: "mistakes"; kicker: string; title: string; pairs: { wrong: string; right: string; why?: string }[] };

export interface ExplainDeck {
  slides: ExplainSlide[];
}

export const SLIDE_LIMITS = { slides: [3, 6], kicker: 40, title: 60, lead: 160, point: 140, points: [2, 6], cards: [2, 3], heading: 32, sub: 60, line: 90, lines: [1, 4], note: 160, cols: [2, 4], rows: [2, 8], cell: 70, pairs: [2, 5], pairText: 90, why: 60 } as const;

const LAYOUT_KEYS: Record<ExplainSlide["layout"], string[]> = {
  rule: ["layout", "kicker", "title", "lead", "points"],
  compare: ["layout", "kicker", "title", "cards", "note"],
  table: ["layout", "kicker", "title", "head", "rows", "note"],
  mistakes: ["layout", "kicker", "title", "pairs"],
};

/** Checks the AI's slides: the layouts, the fields, and every length limit. */
export function checkExplainDeck(value: unknown): Checked<ExplainDeck> {
  const problems: string[] = [];
  const L = SLIDE_LIMITS;
  const text = (v: unknown, path: string, max: number, optional = false): string | undefined => {
    if (v === undefined && optional) return undefined;
    if (typeof v !== "string" || !v.trim()) return void problems.push(`${path}: must be text`);
    const s = v.replace(/\s+/g, " ").trim();
    if (/[<>]/.test(s)) problems.push(`${path}: plain text only, no < or >`);
    if (s.replace(/\*/g, "").length > max) problems.push(`${path}: at most ${max} characters (this has ${s.replace(/\*/g, "").length}); shorten it`);
    if ((s.match(/\*/g) ?? []).length % 2) problems.push(`${path}: the *stars* that mark a highlight must come in pairs`);
    return s;
  };
  const list = (v: unknown, path: string, [min, max]: readonly [number, number]): unknown[] => {
    if (!Array.isArray(v)) return problems.push(`${path}: must be a list`), [];
    if (v.length < min || v.length > max) problems.push(`${path}: ${min} to ${max} entries (this has ${v.length})`);
    return v;
  };
  const raw = value as { slides?: unknown } | null;
  if (!raw || typeof raw !== "object") return { ok: false, problems: ['send { "slides": [ ... ] }'] };
  const slides: ExplainSlide[] = [];
  list(raw.slides, "slides", L.slides).forEach((s, i) => {
    const p = `slides[${i}]`;
    if (!s || typeof s !== "object") return void problems.push(`${p}: must be an object`);
    const o = s as Record<string, unknown>;
    const layout = o.layout as ExplainSlide["layout"];
    if (!(layout in LAYOUT_KEYS)) return void problems.push(`${p}.layout: one of rule, compare, table, mistakes`);
    for (const k of Object.keys(o)) if (!LAYOUT_KEYS[layout].includes(k)) problems.push(`${p}: unknown field "${k}" for layout ${layout}`);
    const kicker = text(o.kicker, `${p}.kicker`, L.kicker) ?? "";
    const title = text(o.title, `${p}.title`, L.title) ?? "";
    if (layout === "rule") {
      const lead = text(o.lead, `${p}.lead`, L.lead, true);
      const points = list(o.points, `${p}.points`, L.points).map((x, k) => text(x, `${p}.points[${k}]`, L.point) ?? "");
      slides.push({ layout, kicker, title, ...(lead ? { lead } : {}), points });
    } else if (layout === "compare") {
      const cards = list(o.cards, `${p}.cards`, L.cards).map((c, k) => {
        const cc = (c ?? {}) as Record<string, unknown>;
        const sub = text(cc.sub, `${p}.cards[${k}].sub`, L.sub, true);
        return { heading: text(cc.heading, `${p}.cards[${k}].heading`, L.heading) ?? "", ...(sub ? { sub } : {}), lines: list(cc.lines, `${p}.cards[${k}].lines`, L.lines).map((x, j) => text(x, `${p}.cards[${k}].lines[${j}]`, L.line) ?? "") };
      });
      const note = text(o.note, `${p}.note`, L.note, true);
      slides.push({ layout, kicker, title, cards, ...(note ? { note } : {}) });
    } else if (layout === "table") {
      const head = list(o.head, `${p}.head`, L.cols).map((x, k) => text(x, `${p}.head[${k}]`, L.cell) ?? "");
      const rows = list(o.rows, `${p}.rows`, L.rows).map((r, k) => {
        if (!Array.isArray(r) || r.length !== head.length) problems.push(`${p}.rows[${k}]: needs ${head.length} cells, one for each column`);
        return (Array.isArray(r) ? r : []).map((x, j) => text(x, `${p}.rows[${k}][${j}]`, L.cell) ?? "");
      });
      const note = text(o.note, `${p}.note`, L.note, true);
      slides.push({ layout, kicker, title, head, rows, ...(note ? { note } : {}) });
    } else {
      const pairs = list(o.pairs, `${p}.pairs`, L.pairs).map((x, k) => {
        const pp = (x ?? {}) as Record<string, unknown>;
        const why = text(pp.why, `${p}.pairs[${k}].why`, L.why, true);
        return { wrong: text(pp.wrong, `${p}.pairs[${k}].wrong`, L.pairText) ?? "", right: text(pp.right, `${p}.pairs[${k}].right`, L.pairText) ?? "", ...(why ? { why } : {}) };
      });
      slides.push({ layout, kicker, title, pairs });
    }
  });
  return problems.length ? { ok: false, problems } : { ok: true, value: { slides } };
}

export interface SlideInfo {
  level: string;
  topic?: string;
  studentLanguage: string;
}

export function explainSystemPrompt(info: SlideInfo): string {
  return `You make explanation slides for an English lesson: what the teacher shows on screen before the exercises, and what the student sees again at home. The student is ${info.level}; their first language is ${info.studentLanguage}. Slides are in simple English.

Make 3 to 6 slides that explain the language the exercises practise: the form, when to use it, how to tell similar forms apart, and the typical mistakes. One idea per slide. Short: a slide is read on a shared screen. Use your own examples, close to the student's everyday life; never copy a coursebook.

Answer with one JSON object and nothing else:
{ "slides": [ slide, ... ] }
Each slide has "layout", "kicker" (a short label above the title, at most 40 characters) and "title" (at most 60 characters), and then:
- "rule": "lead" (optional, at most 160 characters) and "points": 2 to 6 points, at most 140 characters each.
- "compare": "cards": 2 or 3 cards side by side, each { "heading" (at most 32 characters), "sub" (optional, at most 60), "lines": 1 to 4 lines, at most 90 characters each }; "note" (optional, at most 160 characters).
- "table": "head": 2 to 4 column names; "rows": 2 to 8 rows, each with one cell per column, at most 70 characters a cell; "note" (optional).
- "mistakes": "pairs": 2 to 5 { "wrong", "right" (at most 90 characters each), "why" (optional, at most 60) }.
Mark the words that matter with *stars*, e.g. "If it *rains*, we'*ll stay* at home." Plain text otherwise: no HTML, no emoji, no line breaks.
A good set: start with the form (rule or table), then a compare slide for forms that are easy to mix up, and end with typical mistakes.`;
}

/** The exercises in short, so the slides explain what is practised. */
function setSummary(set: ExerciseSet): string {
  const lines = [`Title: ${set.title}`, set.topic ? `Topic: ${set.topic}` : "", set.rule ? `Rule given to the student:\n${set.rule}` : ""];
  for (const tab of set.tabs) {
    const sample = tab.items.slice(0, 3).map((it) => ("question" in it ? it.question : "prompt" in it ? `${it.prompt} → ${it.answer}` : `${it.before} [${it.answer}] ${it.after}`));
    lines.push(`Tab "${tab.title}" (${tab.kind}${"choices" in tab ? `: ${tab.choices.join(" / ")}` : ""}), e.g. ${sample.join(" · ")}`);
  }
  return lines.filter(Boolean).join("\n");
}

/** Writes the explanation slides for a set. Throws GenerationError when it can't (refusal, too long, problems twice). */
export async function buildExplainDeck(llm: LlmClient, info: SlideInfo, set: ExerciseSet, opts: GenerateOptions = {}): Promise<ExplainDeck> {
  return generateChecked(
    llm,
    { system: explainSystemPrompt(info), messages: [{ role: "user", text: `Make the explanation slides for these exercises.\n\n${setSummary(set)}` }], maxTokens: 6000, effort: "medium" },
    checkExplainDeck,
    "the explanation slides",
    opts,
  );
}

/** "*rains*" → highlighted runs, for drawing: [{ text, hi }]. Unpaired stars are left as they are. */
export function richRuns(text: string): { text: string; hi: boolean }[] {
  const parts = text.split("*");
  if (parts.length % 2 === 0) return [{ text, hi: false }];
  return parts.map((t, i) => ({ text: t, hi: i % 2 === 1 })).filter((r) => r.text);
}
