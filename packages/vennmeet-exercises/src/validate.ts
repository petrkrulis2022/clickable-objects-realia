import { TAB_KINDS, type ExerciseSet, type ExerciseTab, type GapItem, type ReadItem, type TabKind, type TranslateItem } from "./types.js";

// The one gate every exercise set passes: the studio checks with it before saving, the relay before storing, and
// the player before showing. Strict on purpose: an unknown field, a wrong type, markup in a string or anything over
// the size limits is a problem, and each problem says where it is (tabs[2].items[4].answer: ...).

export const LIMITS = {
  tabs: 12,
  itemsPerTab: 40,
  choices: 5,
  accept: 10,
  extraWords: 30,
  title: 120,
  tabTitle: 80,
  level: 20,
  topic: 120,
  rule: 1000,
  instructions: 400,
  language: 40,
  /** before, after, and a translate item's prompt, answer and accepted answers. */
  sentence: 300,
  /** A gap's answer, its accepted answers, a distractor, a bank word. */
  answer: 80,
  hint: 60,
  /** A `read` tab's text, and its questions' options. */
  readText: 4000,
  readOptions: 4,
  readOption: 160,
  tag: 40,
  choice: 30,
  /** All the text of one set together. */
  totalChars: 150_000,
} as const;

/** The alphabet of set ids: no 0/o, 1/l/i, so an id can be read out or typed from a screenshot. */
export const SET_ID_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";
export const SET_ID_LENGTH = 12;
export const SET_ID_RE = /^[23456789abcdefghjkmnpqrstuvwxyz]{12}$/;

export type ValidationResult = { ok: true; set: ExerciseSet } | { ok: false; problems: string[] };

const MAX_PROBLEMS = 40;
const LANG_CODE_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;
// Markup, character references, control characters (a newline only where a field allows it) and the
// direction-override characters that can make text read differently from what it is.
const MARKUP_RE = /[<>]/;
const ENTITY_RE = /&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i;
const CONTROL_RE = /[\u0000-\u0009\u000b-\u001f\u007f]/;
const BIDI_RE = /[‪-‮⁦-⁩]/;

class Checker {
  problems: string[] = [];
  chars = 0;

  problem(path: string, message: string): void {
    if (this.problems.length < MAX_PROBLEMS) this.problems.push(`${path}: ${message}`);
  }

  isObject(value: unknown, path: string): value is Record<string, unknown> {
    if (value && typeof value === "object" && !Array.isArray(value)) return true;
    this.problem(path, "must be an object");
    return false;
  }

  onlyKeys(obj: Record<string, unknown>, allowed: readonly string[], path: string): void {
    for (const key of Object.keys(obj)) if (!allowed.includes(key)) this.problem(path, `unknown field "${key}"`);
  }

  /** A plain-text string, trimmed, `min`–`max` characters. Returns undefined (and notes a problem) if it isn't. */
  text(value: unknown, path: string, max: number, opts: { min?: number; newlines?: boolean } = {}): string | undefined {
    const min = opts.min ?? 1;
    if (typeof value !== "string") {
      this.problem(path, "must be text");
      return undefined;
    }
    const s = value.replace(/\r\n?/g, "\n").trim();
    if (s.length < min || s.length > max) {
      this.problem(path, min > 0 ? `must be ${min}–${max} characters` : `must be at most ${max} characters`);
      return undefined;
    }
    if (MARKUP_RE.test(s) || ENTITY_RE.test(s)) {
      this.problem(path, "must be plain text: no HTML (< > or &...;)");
      return undefined;
    }
    if (BIDI_RE.test(s) || CONTROL_RE.test(s) || (!opts.newlines && s.includes("\n"))) {
      this.problem(path, opts.newlines ? "has a character that isn't allowed" : "must be one line, without special characters");
      return undefined;
    }
    this.chars += s.length;
    return s;
  }

  optionalText(obj: Record<string, unknown>, key: string, path: string, max: number, opts: { newlines?: boolean } = {}): string | undefined {
    if (obj[key] === undefined) return undefined;
    return this.text(obj[key], `${path}.${key}`, max, opts);
  }

  list(value: unknown, path: string, min: number, max: number): unknown[] | undefined {
    if (!Array.isArray(value)) {
      this.problem(path, "must be a list");
      return undefined;
    }
    if (value.length < min || value.length > max) {
      this.problem(path, min > 0 ? `must have ${min}–${max} entries` : `must have at most ${max} entries`);
      return undefined;
    }
    return value;
  }

  textList(value: unknown, path: string, maxEntries: number, maxChars: number): string[] | undefined {
    const arr = this.list(value, path, 0, maxEntries);
    if (!arr) return undefined;
    const out: string[] = [];
    arr.forEach((v, i) => {
      const s = this.text(v, `${path}[${i}]`, maxChars);
      if (s !== undefined) out.push(s);
    });
    return out;
  }
}

const SET_KEYS = ["version", "id", "title", "level", "topic", "rule", "studentLanguage", "studentLanguageCode", "tabs"] as const;
const TAB_KEYS: Record<TabKind, readonly string[]> = {
  choose: ["kind", "title", "instructions", "choices", "items"],
  "choose-drag": ["kind", "title", "instructions", "choices", "items", "extraWords"],
  drag: ["kind", "title", "instructions", "items", "extraWords"],
  say: ["kind", "title", "instructions", "items"],
  translate: ["kind", "title", "instructions", "items"],
  correct: ["kind", "title", "instructions", "items"],
  read: ["kind", "title", "instructions", "text", "items"],
};
const READ_ITEM_KEYS = ["question", "options", "answer", "tag"] as const;
const GAP_ITEM_KEYS = ["before", "after", "answer", "hint", "accept", "choice", "distractor", "tag"] as const;
const TRANSLATE_ITEM_KEYS = ["prompt", "answer", "accept", "tag"] as const;

function gapItem(c: Checker, raw: unknown, path: string, choiceCount: number | null): GapItem | undefined {
  if (!c.isObject(raw, path)) return undefined;
  c.onlyKeys(raw, GAP_ITEM_KEYS, path);
  const item: GapItem = {
    before: raw.before === undefined ? "" : (c.text(raw.before, `${path}.before`, LIMITS.sentence, { min: 0 }) ?? ""),
    after: raw.after === undefined ? "" : (c.text(raw.after, `${path}.after`, LIMITS.sentence, { min: 0 }) ?? ""),
    answer: c.text(raw.answer, `${path}.answer`, LIMITS.answer) ?? "",
  };
  const hint = c.optionalText(raw, "hint", path, LIMITS.hint);
  if (hint) item.hint = hint;
  if (raw.accept !== undefined) {
    const accept = c.textList(raw.accept, `${path}.accept`, LIMITS.accept, LIMITS.answer);
    if (accept?.length) item.accept = accept;
  }
  const distractor = c.optionalText(raw, "distractor", path, LIMITS.answer);
  if (distractor) item.distractor = distractor;
  const tag = c.optionalText(raw, "tag", path, LIMITS.tag);
  if (tag) item.tag = tag;
  if (choiceCount !== null) {
    if (!Number.isInteger(raw.choice) || (raw.choice as number) < 0 || (raw.choice as number) >= choiceCount) {
      c.problem(`${path}.choice`, `must be the number of the right choice: 0 to ${choiceCount - 1}`);
    } else {
      item.choice = raw.choice as number;
    }
  } else if (raw.choice !== undefined) {
    c.problem(`${path}.choice`, "only tabs of kind choose and choose-drag have choices");
  }
  return item;
}

function translateItem(c: Checker, raw: unknown, path: string): TranslateItem | undefined {
  if (!c.isObject(raw, path)) return undefined;
  c.onlyKeys(raw, TRANSLATE_ITEM_KEYS, path);
  const item: TranslateItem = {
    prompt: c.text(raw.prompt, `${path}.prompt`, LIMITS.sentence) ?? "",
    answer: c.text(raw.answer, `${path}.answer`, LIMITS.sentence) ?? "",
  };
  if (raw.accept !== undefined) {
    const accept = c.textList(raw.accept, `${path}.accept`, LIMITS.accept, LIMITS.sentence);
    if (accept?.length) item.accept = accept;
  }
  const tag = c.optionalText(raw, "tag", path, LIMITS.tag);
  if (tag) item.tag = tag;
  return item;
}

function readItem(c: Checker, raw: unknown, path: string): ReadItem | undefined {
  if (!c.isObject(raw, path)) return undefined;
  c.onlyKeys(raw, READ_ITEM_KEYS, path);
  const question = c.text(raw.question, `${path}.question`, LIMITS.sentence) ?? "";
  const list = c.list(raw.options, `${path}.options`, 2, LIMITS.readOptions) ?? [];
  const options = list.map((o, i) => c.text(o, `${path}.options[${i}]`, LIMITS.readOption) ?? "");
  if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) c.problem(`${path}.options`, "must all be different");
  const item: ReadItem = { question, options, answer: 0 };
  if (!Number.isInteger(raw.answer) || (raw.answer as number) < 0 || (raw.answer as number) >= Math.max(options.length, 1)) {
    c.problem(`${path}.answer`, `must be the number of the right option: 0 to ${Math.max(options.length - 1, 0)}`);
  } else item.answer = raw.answer as number;
  const tag = c.optionalText(raw, "tag", path, LIMITS.tag);
  if (tag) item.tag = tag;
  return item;
}

function tab(c: Checker, raw: unknown, path: string): ExerciseTab | undefined {
  if (!c.isObject(raw, path)) return undefined;
  const kind = raw.kind as TabKind;
  if (!TAB_KINDS.includes(kind)) {
    c.problem(`${path}.kind`, `must be one of ${TAB_KINDS.join(", ")}`);
    return undefined;
  }
  c.onlyKeys(raw, TAB_KEYS[kind], path);
  const title = c.text(raw.title, `${path}.title`, LIMITS.tabTitle) ?? "";
  const instructions = c.optionalText(raw, "instructions", path, LIMITS.instructions);
  const head = instructions ? { title, instructions } : { title };

  // choose kinds: the labels, and how many there are (each item's `choice` is checked against that count).
  let choices: string[] = [];
  let choiceCount: number | null = null;
  if (kind === "choose" || kind === "choose-drag") {
    const list = c.list(raw.choices, `${path}.choices`, 2, LIMITS.choices);
    choiceCount = list?.length ?? 2;
    choices = (list ?? []).map((v, i) => c.text(v, `${path}.choices[${i}]`, LIMITS.choice) ?? "");
    if (new Set(choices.map((s) => s.toLowerCase())).size !== choices.length) c.problem(`${path}.choices`, "must all be different");
  }

  const rawItems = c.list(raw.items, `${path}.items`, 1, LIMITS.itemsPerTab) ?? [];
  let extraWords: string[] | undefined;
  if ((kind === "choose-drag" || kind === "drag") && raw.extraWords !== undefined) {
    extraWords = c.textList(raw.extraWords, `${path}.extraWords`, LIMITS.extraWords, LIMITS.answer);
  }

  if (kind === "translate" || kind === "correct") {
    const items = rawItems.map((it, i) => translateItem(c, it, `${path}.items[${i}]`)).filter((x): x is TranslateItem => !!x);
    return { kind, ...head, items };
  }
  if (kind === "read") {
    const text = c.text(raw.text, `${path}.text`, LIMITS.readText, { newlines: true }) ?? "";
    const items = rawItems.map((it, i) => readItem(c, it, `${path}.items[${i}]`)).filter((x): x is ReadItem => !!x);
    return { kind, ...head, text, items };
  }
  const items = rawItems.map((it, i) => gapItem(c, it, `${path}.items[${i}]`, choiceCount)).filter((x): x is GapItem => !!x);
  const extra = extraWords?.length ? { extraWords } : {};
  switch (kind) {
    case "choose":
      return { kind, ...head, choices, items };
    case "choose-drag":
      return { kind, ...head, choices, items, ...extra };
    case "drag":
      return { kind, ...head, items, ...extra };
    default:
      return { kind, ...head, items };
  }
}

/**
 * Checks a value (parsed JSON) against the exercise-set format. On success, `set` is a clean copy: strings trimmed,
 * nothing that wasn't checked. On failure, `problems` lists what to fix, at most 40.
 */
export function validateExerciseSet(json: unknown): ValidationResult {
  const c = new Checker();
  if (!c.isObject(json, "set")) return { ok: false, problems: c.problems };
  c.onlyKeys(json, SET_KEYS, "set");

  if (json.version !== undefined && json.version !== 1) c.problem("set.version", "must be 1");
  if (json.id !== undefined && (typeof json.id !== "string" || !SET_ID_RE.test(json.id))) {
    c.problem("set.id", `must be ${SET_ID_LENGTH} characters from ${SET_ID_ALPHABET}`);
  }
  const set: ExerciseSet = { version: 1, title: c.text(json.title, "set.title", LIMITS.title) ?? "", tabs: [] };
  if (typeof json.id === "string" && SET_ID_RE.test(json.id)) set.id = json.id;
  const level = c.optionalText(json, "level", "set", LIMITS.level);
  if (level) set.level = level;
  const topic = c.optionalText(json, "topic", "set", LIMITS.topic);
  if (topic) set.topic = topic;
  const rule = c.optionalText(json, "rule", "set", LIMITS.rule, { newlines: true });
  if (rule) set.rule = rule;
  const lang = c.optionalText(json, "studentLanguage", "set", LIMITS.language);
  if (lang) set.studentLanguage = lang;
  if (json.studentLanguageCode !== undefined) {
    if (typeof json.studentLanguageCode !== "string" || !LANG_CODE_RE.test(json.studentLanguageCode)) {
      c.problem("set.studentLanguageCode", 'must be a language code such as "cs" or "pt-BR"');
    } else {
      set.studentLanguageCode = json.studentLanguageCode;
    }
  }

  const tabs = c.list(json.tabs, "set.tabs", 1, LIMITS.tabs) ?? [];
  tabs.forEach((t, i) => {
    const checked = tab(c, t, `set.tabs[${i}]`);
    if (checked) set.tabs.push(checked);
  });

  if (c.chars > LIMITS.totalChars) c.problem("set", `has too much text (${c.chars} characters; at most ${LIMITS.totalChars})`);
  return c.problems.length ? { ok: false, problems: c.problems } : { ok: true, set };
}
