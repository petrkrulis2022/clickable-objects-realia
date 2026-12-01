import {
  FLAG_CHECK,
  FLAG_NOT_IN_PDF,
  countFlags,
  loadValidPack,
  normalizePack,
  validatePack,
  type FlagCount,
  type LessonPack,
  type NoteCard,
  type PackItem,
} from "@realia/shared";
import type { LlmClient, PromptBlock } from "./llm.js";
import { GeneratorError } from "./realiaLesson.js";

// The fifth door (docs/PRD.md, "17."): the teacher's own lesson plan —
// a PDF, a Word file or pasted text — becomes a draft lesson. The model
// keeps her words and adds only structure. That is enforced here, not
// just asked for: every line that comes back is looked up in her text,
// and a line that isn't there comes back marked, never silently kept.

/** Below this much extracted text, a PDF is a scan: it drafts, but can't be checked. */
const MIN_CHECKABLE_CHARS = 200;

const NOTE_CARD_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "lines"],
  properties: {
    title: { type: "string", description: "A short label you write, e.g. 'Lead-in — say this'. Titles are the only words you add." },
    lines: {
      type: "array",
      description: "The teacher's own words, each line copied from her plan. Put \"double quotes\" around what she says aloud. Put → before an answer.",
      items: { type: "string" },
    },
  },
} as const;

const STAGE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "title", "minutes", "notes", "slide", "gap"],
  properties: {
    kind: { type: "string", enum: ["talk", "slide", "gap"] },
    title: { type: "string", description: "The stage's name, as her plan names it or a short label." },
    minutes: { type: "number", description: "Planned minutes if her plan gives them, otherwise 0." },
    notes: { type: "array", items: NOTE_CARD_SCHEMA },
    slide: {
      type: "object",
      additionalProperties: false,
      required: ["heading", "subheading", "lines"],
      description: "slide only (empty otherwise): what both people see. Her example sentences or practice sentences, never their answers.",
      properties: {
        heading: { type: "string" },
        subheading: { type: "string" },
        lines: { type: "array", items: { type: "string" } },
      },
    },
    gap: {
      type: "object",
      additionalProperties: false,
      required: ["sentences", "bank"],
      description: "gap only (empty otherwise): a fill-in exercise WITH a word bank in her plan.",
      properties: {
        sentences: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["text", "answers"],
            properties: {
              text: { type: "string", description: "The sentence exactly as in her plan, each gap written ___." },
              answers: { type: "array", description: "Per gap, in order: the bank entry that fills it.", items: { type: "string" } },
            },
          },
        },
        bank: { type: "array", description: "Her word bank, every entry, exactly as written.", items: { type: "string" } },
      },
    },
  },
} as const;

export const LESSON_PLAN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "stages"],
  properties: {
    title: { type: "string" },
    stages: { type: "array", items: STAGE_SCHEMA },
  },
} as const;

export const LESSON_PLAN_SYSTEM_PROMPT = `You turn an English teacher's own lesson plan into a Realia lesson: stages she moves through in a video call, with private notes for her and pages her student sees.

Keep her words. This is the rule everything else serves. Every line you return is checked against her plan, and any line that is not in it is flagged to her. So:
- Copy her sentences. Do not paraphrase, summarise, correct, shorten or improve them.
- Never add examples, exercises, explanations, transitions or anything she did not write.
- The only words you write yourself are short titles (stage titles, card titles, slide headings) and — only where an exercise has no answer anywhere in her plan — that answer.

Structure you add:
- Stages, in her order. kind "talk" is a stage where she only talks (the student sees nothing new). kind "slide" puts a page in front of the student. kind "gap" is a drag-and-drop fill-in exercise.
- notes: her private cards for each stage. Put "double quotes" around what she says aloud. Put → before an answer, e.g. 1. If I ___ (leave) earlier, I ___ (not miss) my flight. → had left / wouldn't have missed
- If her answer key is somewhere else (the back of the plan), move each answer next to its exercise, after →.
- If an exercise has no answer anywhere in her plan, write the answer yourself and end it with exactly ${FLAG_CHECK} — she confirms every one before the lesson.
- slide: for her example lists and practice sentences the student should see: heading (your short title), subheading (optional, e.g. the instruction), up to 8 lines. A slide never shows an answer: no →, no [brackets]. Practice sentences keep their ___ gaps; their answers go in that stage's notes.
- gap: only for a fill-in exercise that has a word bank in her plan, with at least two bank entries that fit no gap. Otherwise make it a slide, with the answers in its notes.
- minutes: only if her plan gives timings; otherwise 0.

For fields a stage's kind doesn't use, return empty values: slide {heading: "", subheading: "", lines: []}, gap {sentences: [], bank: []}.`;

// --- What the model returns. ---

interface ModelStage {
  kind: "talk" | "slide" | "gap";
  title: string;
  minutes: number;
  notes: NoteCard[];
  slide: { heading: string; subheading: string; lines: string[] };
  gap: { sentences: { text: string; answers: string[] }[]; bank: string[] };
}
interface ModelLessonPlan {
  title: string;
  stages: ModelStage[];
}

// --- Keep words. ---

/** What "the same words" means: case, spacing, quote and dash styles, list numbering, our marks and gap styles don't count. */
export function normaliseForCompare(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[‘’ʼ`´]/g, "'")
    .replace(/["“”„«»]/g, "")
    .replace(/[‐‑‒–—―]/g, "-")
    .replace(/…/g, "...")
    .replace(/\[\d+\]|_{2,}/g, " ___ ")
    // List numbering and bullets, at a line start or inside a joined line ("… exam. 2. You ___ …").
    .replace(/(^|\s)(\d{1,2}[.)]|[-•*·])\s+/g, "$1")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** The PDF's text, in the two spellings a line might match: as extracted, and with end-of-line hyphenation joined. */
export function pdfHaystacks(pdfText: string): string[] {
  return [normaliseForCompare(pdfText), normaliseForCompare(pdfText.replace(/-\s*\n\s*/g, ""))];
}

function found(haystacks: string[], text: string): boolean {
  const needle = normaliseForCompare(text);
  return needle === "" || haystacks.some((h) => h.includes(needle));
}

/**
 * One notes line: the part before → must be in her plan; so must the
 * answer after it (each "/"-separated part), unless it is marked as
 * written by the model. Returns the line, flagged if anything is not.
 */
function checkNoteLine(haystacks: string[], line: string): string {
  if (line.includes("⚑") && !line.trimEnd().endsWith(FLAG_CHECK)) return line; // already flagged
  const arrow = line.indexOf("→");
  const head = arrow >= 0 ? line.slice(0, arrow) : line;
  const answer = arrow >= 0 ? line.slice(arrow + 1) : "";
  const answerWritten = answer.trimEnd().endsWith(FLAG_CHECK);
  const headOk = found(haystacks, head);
  const answerOk = answerWritten || answer.trim() === "" || answer.split("/").every((part) => found(haystacks, part));
  return headOk && answerOk ? line : `${line} ${FLAG_NOT_IN_PDF}`;
}

function checkText(haystacks: string[], text: string): string {
  return found(haystacks, text) ? text : `${text} ${FLAG_NOT_IN_PDF}`;
}

/** Marks every notes line, slide line and gap sentence that isn't in her plan. Titles and headings are exempt. */
export function checkKeepWords(pack: LessonPack, pdfText: string): LessonPack {
  const haystacks = pdfHaystacks(pdfText);
  // A gap's chips are her word bank, so they are her words too.
  const chips = new Set(pack.items.filter((i) => i.kind === "gap").flatMap((i) => [...i.pairs.map((p) => p.objectId), ...(i.distractors ?? [])]));
  return {
    ...pack,
    draggables: pack.draggables.map((d) => (chips.has(d.id) ? { ...d, label: checkText(haystacks, d.label) } : d)),
    items: pack.items.map((item): PackItem => ({
      ...item,
      ...(item.notes ? { notes: item.notes.map((card) => ({ ...card, lines: card.lines.map((l) => checkNoteLine(haystacks, l)) })) } : {}),
      ...(item.slide ? { slide: { ...item.slide, lines: item.slide.lines.map((l) => checkText(haystacks, l)) } } : {}),
      ...(item.kind === "gap" ? { prompt: checkText(haystacks, item.prompt) } : {}),
    })),
  };
}

// --- Model output to pack. ---

function slug(text: string, fallback: string): string {
  const s = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return s || fallback;
}

/**
 * A gap stage becomes a gap item when its bank can carry it (every
 * answer is in the bank, and at least two entries fit no gap — or the
 * last gap is solved by elimination). Otherwise it becomes a slide of
 * its sentences, with the answers in its notes: the words are hers
 * either way, only the mechanic changes.
 */
function gapStage(stage: ModelStage, id: string, out: { draggables: LessonPack["draggables"]; zones: LessonPack["zones"] }): PackItem {
  const sentences = stage.gap.sentences.filter((s) => s.text.trim());
  const bank = [...new Set(stage.gap.bank.map((b) => b.trim()).filter(Boolean))];
  const gapsIn = (t: string) => (t.match(/_{2,}/g) ?? []).length;
  const answers = sentences.flatMap((s) => s.answers.map((a) => a.trim()));
  const distractors = bank.filter((b) => !answers.includes(b));
  const playable =
    sentences.length > 0 &&
    sentences.every((s) => gapsIn(s.text) > 0 && gapsIn(s.text) === s.answers.length) &&
    answers.every((a) => bank.includes(a)) &&
    distractors.length >= 2;

  if (!playable) {
    const answerLines = sentences.map((s) => `${s.text} → ${s.answers.join(" / ") || FLAG_CHECK}`);
    return {
      id,
      kind: "slide",
      prompt: stage.title || "Practice",
      pairs: [],
      slide: { heading: stage.title || "Practice", lines: sentences.slice(0, 8).map((s) => s.text) },
      notes: [...stage.notes, ...(answerLines.length ? [{ title: "Answers", lines: answerLines }] : [])],
    };
  }

  // One gap item per stage: the sentences in one text, gaps numbered across it.
  let n = 0;
  const pairs: PackItem["pairs"] = [];
  const text = sentences
    .map((s) => {
      let i = 0;
      return s.text.replace(/_{2,}/g, () => {
        n += 1;
        const zoneId = `${id}--g${n}`;
        out.zones.push({ id: zoneId, label: String(n) });
        const answer = s.answers[i++];
        // An entry right in two gaps gets a chip per gap.
        const objectId = `${id}--a${n}`;
        out.draggables.push({ id: objectId, label: answer });
        pairs.push({ objectId, zoneId });
        return `[${n}]`;
      });
    })
    .join(" ");
  const wrong = distractors.map((d, i) => {
    const objectId = `${id}--x${i + 1}`;
    out.draggables.push({ id: objectId, label: d });
    return objectId;
  });
  return {
    id,
    kind: "gap",
    prompt: text,
    pairs,
    distractors: wrong,
    ...(stage.notes.length ? { notes: stage.notes } : {}),
  };
}

/** A lesson-plan lesson has no word cards, so the translation language only matters if she adds some later. */
export function toLessonPack(model: ModelLessonPlan, packId: string, translationLang = "en"): LessonPack {
  const out = { draggables: [] as LessonPack["draggables"], zones: [] as LessonPack["zones"] };
  const used = new Set<string>();
  const items = model.stages.map((stage, i): PackItem => {
    let id = slug(stage.title, `stage-${i + 1}`);
    for (let k = 2; used.has(id); k++) id = `${slug(stage.title, "stage").slice(0, 28)}-${k}`;
    used.add(id);
    const minutes = typeof stage.minutes === "number" && stage.minutes > 0 && stage.minutes <= 90 ? { minutes: stage.minutes } : {};
    const notes = (stage.notes ?? []).filter((c) => c.lines?.length);
    if (stage.kind === "gap") return { ...gapStage({ ...stage, notes }, id, out), ...minutes };
    const base = { id, prompt: stage.title || `Stage ${i + 1}`, pairs: [], ...minutes, ...(notes.length ? { notes } : {}) };
    if (stage.kind === "slide") {
      const sub = stage.slide.subheading.trim();
      return {
        ...base,
        kind: "slide",
        slide: { heading: stage.slide.heading.trim() || stage.title, ...(sub ? { subheading: sub } : {}), lines: stage.slide.lines.filter((l) => l.trim()) },
      };
    }
    return { ...base, kind: "talk" };
  });
  return normalizePack({
    id: packId,
    title: model.title.trim() || "My lesson",
    translationLang,
    scenery: [],
    draggables: out.draggables,
    zones: out.zones,
    backdrops: {},
    sentenceTemplate: "",
    cards: [],
    items,
  });
}

// --- The draft. ---

export interface LessonPlanRequest {
  packId: string;
  /** Her plan's text: extracted from the PDF or Word file, or pasted. What every line is checked against. */
  text: string;
  /** The PDF itself, when there is one: the model reads its layout and tables. In memory for this call only. */
  pdfBase64?: string;
  translationLang?: string;
}

export interface LessonPlanDraft {
  pack: LessonPack;
  /** True when the PDF had no text to check against (a scan): nothing could be flagged. */
  unchecked: boolean;
  flags: FlagCount;
  attempts: number;
}

export async function draftLessonPlan(req: LessonPlanRequest, llm: LlmClient): Promise<LessonPlanDraft> {
  const content: PromptBlock[] = [];
  if (req.pdfBase64) content.push({ type: "document", base64: req.pdfBase64 });
  content.push({ type: "text", text: req.text.trim() ? `Her lesson plan, as text:\n\n${req.text}` : "Her lesson plan is the PDF above." });

  const unchecked = normaliseForCompare(req.text).length < MIN_CHECKABLE_CHARS;
  let lastProblems: string[] = [];
  let lastRaw = "";
  for (let attempt = 1; attempt <= 2; attempt++) {
    const messages: PromptBlock[] =
      attempt === 1
        ? content
        : [...content, { type: "text", text: `Your previous answer could not be used:\n- ${lastProblems.slice(0, 12).join("\n- ")}\nReturn the whole lesson again, fixed.` }];
    const res = await llm.generateJson({ system: LESSON_PLAN_SYSTEM_PROMPT, content: messages, schema: LESSON_PLAN_SCHEMA });
    lastRaw = res.text;
    if (res.stopReason === "refusal") throw new GeneratorError("The model declined to draft this lesson.", ["the model declined"], res.text);
    let model: ModelLessonPlan;
    try {
      model = JSON.parse(res.text) as ModelLessonPlan;
    } catch {
      lastProblems = ["the answer was not valid JSON"];
      continue;
    }
    if (!Array.isArray(model.stages) || model.stages.length === 0) {
      lastProblems = ["the lesson has no stages"];
      continue;
    }
    let pack: LessonPack;
    try {
      pack = toLessonPack(model, req.packId, req.translationLang || undefined);
    } catch (err) {
      lastProblems = [err instanceof Error ? err.message : String(err)];
      continue;
    }
    if (!unchecked) pack = checkKeepWords(pack, req.text);
    const problems = validatePack(pack, { allowFlags: true });
    if (problems.length) {
      lastProblems = problems;
      continue;
    }
    return { pack: loadValidPack(pack, { allowFlags: true }), unchecked, flags: countFlags(pack), attempts: attempt };
  }
  throw new GeneratorError("The lesson could not be built from your plan.", lastProblems, lastRaw);
}

