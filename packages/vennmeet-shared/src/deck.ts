import type { Card, Deck } from "./index.js";

// The one deck validator. The extension's deck editor imports files with it (importDeckJson), the teacher studio
// checks every deck an AI writes with it, and the relay checks a lesson's deck with it before storing it. A deck
// that won't render is refused with what's wrong, never saved half-broken.
//
// Without `limits` it is exactly the editor's import rules. With `limits` (the studio and the relay) it also caps
// how much text a deck may hold, so a deck someone sends can't fill storage or a panel.

/** An import that can't be used, with what's wrong in plain words. */
export class DeckImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DeckImportError";
  }
}

/** The card kinds a private deck may hold ("decision" and "action" belong to the shared layer, made live). */
export const PRIVATE_CARD_KINDS = ["phrase", "list", "checklist", "number", "note", "goal"] as const;

export interface DeckLimits {
  name: number;
  template: number;
  sections: number;
  sectionTitle: number;
  cardsPerSection: number;
  /** Any one piece of text on a card: a title, a note, one line, one item. */
  text: number;
  /** Lines of a list, items of a checklist. */
  lines: number;
  /** All the text of the deck together. */
  totalChars: number;
}

/** Generous for a lesson (a plan is 6 to 12 sections of a few cards), small enough to store per teacher. */
export const DECK_LIMITS: DeckLimits = {
  name: 200,
  template: 60,
  sections: 40,
  sectionTitle: 120,
  cardsPerSection: 40,
  text: 4000,
  lines: 100,
  totalChars: 200_000,
};

export interface DeckCheckOptions {
  /** Fresh ids for the deck, its sections and its cards. Default: crypto.randomUUID(). */
  newId?: () => string;
  /** Caps on size; none: the editor's import rules exactly. */
  limits?: DeckLimits;
  /** The deck's createdAt and updatedAt. Default: now. */
  now?: () => Date;
}

function defaultId(): string {
  return (globalThis as unknown as { crypto: { randomUUID(): string } }).crypto.randomUUID();
}

class DeckChecker {
  chars = 0;
  constructor(
    readonly newId: () => string,
    readonly limits: DeckLimits | undefined,
  ) {}

  text(v: unknown, where: string, required = true): string {
    if (typeof v === "string") return this.counted(v, where);
    if (v === undefined && !required) return "";
    throw new DeckImportError(`${where} must be text`);
  }

  counted(s: string, where: string, max = this.limits?.text): string {
    if (this.limits) {
      if (max !== undefined && s.length > max) throw new DeckImportError(`${where} is too long (at most ${max} characters)`);
      this.chars += s.length;
      if (this.chars > this.limits.totalChars) throw new DeckImportError(`The deck has too much text (at most ${this.limits.totalChars} characters)`);
    }
    return s;
  }

  lines(v: unknown, where: string): string[] {
    if (!Array.isArray(v) || v.some((l) => typeof l !== "string")) throw new DeckImportError(`${where} must be a list of text lines`);
    this.count(v, where);
    return (v as string[]).map((l, i) => this.counted(l, `${where} line ${i + 1}`));
  }

  count(list: unknown[], where: string): void {
    if (this.limits && list.length > this.limits.lines) throw new DeckImportError(`${where} has too many entries (at most ${this.limits.lines})`);
  }

  /** One card, checked field by field. Ids are always fresh. */
  card(c: unknown, where: string): Card {
    if (!c || typeof c !== "object") throw new DeckImportError(`${where} is not a card`);
    const card = c as Record<string, unknown>;
    const id = this.newId();
    switch (card.kind) {
      case "phrase":
        return { id, kind: "phrase", ...(card.title !== undefined ? { title: this.text(card.title, `${where} title`) } : {}), text: this.text(card.text, `${where} text`) };
      case "list":
        return { id, kind: "list", title: this.text(card.title, `${where} title`), lines: this.lines(card.lines, `${where} lines`) };
      case "checklist": {
        if (!Array.isArray(card.items)) throw new DeckImportError(`${where} items must be a list`);
        this.count(card.items, `${where} items`);
        const items = card.items.map((it, i) =>
          typeof it === "string"
            ? { text: this.counted(it, `${where} item ${i + 1}`), done: false }
            : { text: this.text((it as Record<string, unknown>)?.text, `${where} item ${i + 1}`), done: (it as Record<string, unknown>)?.done === true },
        );
        return { id, kind: "checklist", title: this.text(card.title, `${where} title`), items };
      }
      case "number":
        return {
          id,
          kind: "number",
          title: this.text(card.title, `${where} title`),
          value: this.text(card.value, `${where} value`),
          ...(card.spoken !== undefined ? { spoken: this.text(card.spoken, `${where} spoken`) } : {}),
        };
      case "note":
        return { id, kind: "note", title: this.text(card.title, `${where} title`), text: this.text(card.text, `${where} text`) };
      case "goal":
        return {
          id,
          kind: "goal",
          title: this.text(card.title, `${where} title`),
          want: this.text(card.want, `${where} want`),
          ...(card.walkAway !== undefined ? { walkAway: this.text(card.walkAway, `${where} walkAway`) } : {}),
        };
      default:
        throw new DeckImportError(`${where} has kind "${String(card.kind)}" — use one of: ${PRIVATE_CARD_KINDS.join(", ")}`);
    }
  }

  debrief(v: unknown): Deck["debrief"] | undefined {
    if (!v || typeof v !== "object") return undefined;
    if (!this.limits) return v as Deck["debrief"]; // the editor's import keeps its own debrief as it is
    const d = v as Record<string, unknown>;
    return {
      surprised: this.text(d.surprised, "The debrief's surprised"),
      better: this.text(d.better, "The debrief's better"),
      followUp: this.text(d.followUp, "The debrief's followUp"),
      at: this.text(d.at, "The debrief's at"),
    };
  }
}

/**
 * Checks a deck: one exported from the extension's editor, or one written by hand (or by an assistant) in the same
 * shape. Returns a clean copy, or throws DeckImportError saying what's wrong. Missing housekeeping fields get
 * defaults (a private deck, template "imported"), and every id is fresh, so importing the same deck twice never
 * collides with an existing one. Fields the format doesn't know are left out.
 */
export function checkDeck(value: unknown, opts: DeckCheckOptions = {}): Deck {
  const c = new DeckChecker(opts.newId ?? defaultId, opts.limits);
  const limits = opts.limits;
  if (!value || typeof value !== "object") throw new DeckImportError("The file must contain one deck object");
  const d = value as Record<string, unknown>;
  if (typeof d.name !== "string" || !d.name.trim()) throw new DeckImportError('The deck needs a "name"');
  c.counted(d.name, 'The deck\'s "name"', limits?.name);
  if (!Array.isArray(d.sections) || d.sections.length === 0) throw new DeckImportError('The deck needs "sections", with at least one');
  if (limits && d.sections.length > limits.sections) throw new DeckImportError(`The deck has too many sections (at most ${limits.sections})`);
  const visibility = d.visibility === undefined ? "private" : d.visibility;
  if (visibility !== "private" && visibility !== "shared") throw new DeckImportError('"visibility" must be "private" or "shared"');

  const sections = d.sections.map((raw, si) => {
    const section = raw as Record<string, unknown>;
    const where = `Section ${si + 1}`;
    if (!section || typeof section.title !== "string" || !section.title.trim()) throw new DeckImportError(`${where} needs a "title"`);
    c.counted(section.title, `${where} title`, limits?.sectionTitle);
    if (!Array.isArray(section.cards)) throw new DeckImportError(`${where} ("${section.title}") needs "cards"`);
    if (limits && section.cards.length > limits.cardsPerSection) {
      throw new DeckImportError(`${where} ("${section.title}") has too many cards (at most ${limits.cardsPerSection})`);
    }
    return { id: c.newId(), title: section.title, cards: section.cards.map((card, ci) => c.card(card, `${where} ("${section.title}"), card ${ci + 1}`)) };
  });

  let template = "imported";
  if (typeof d.template === "string") template = limits ? c.counted(d.template, 'The deck\'s "template"', limits.template) : d.template;
  const debrief = c.debrief(d.debrief);
  const now = (opts.now ?? (() => new Date()))().toISOString();
  return {
    id: c.newId(),
    name: d.name,
    template,
    visibility,
    sections,
    ...(debrief ? { debrief } : {}),
    createdAt: now,
    updatedAt: now,
  };
}

/** checkDeck for a file's text: JSON that doesn't parse is refused the same way, with the parser's reason. */
export function parseDeckJson(json: string, opts: DeckCheckOptions = {}): Deck {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    throw new DeckImportError(`This isn't valid JSON (${err instanceof Error ? err.message : String(err)})`);
  }
  return checkDeck(parsed, opts);
}
