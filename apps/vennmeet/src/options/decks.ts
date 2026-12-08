import type { Card, Deck, Template, Visibility } from "@vennmeet/shared";

const DECKS_KEY = "venn.decks"; // Record<id, Deck>

function genId(): string {
  return crypto.randomUUID();
}

// Adding an id to a Card-minus-id can't change which union member it
// is, but TS's inference doesn't track that through a spread inside
// .map() on a discriminated union — this makes the (sound) cast explicit
// in one place instead of silencing it ad hoc at every call site.
function withId(card: Omit<Card, "id">): Card {
  return { ...card, id: genId() } as Card;
}

function reId(card: Card): Card {
  return { ...card, id: genId() } as Card;
}

async function readAll(): Promise<Record<string, Deck>> {
  const result = await chrome.storage.local.get(DECKS_KEY);
  return (result[DECKS_KEY] as Record<string, Deck> | undefined) ?? {};
}

async function writeAll(decks: Record<string, Deck>): Promise<void> {
  await chrome.storage.local.set({ [DECKS_KEY]: decks });
}

export async function listDecks(): Promise<Deck[]> {
  const decks = await readAll();
  return Object.values(decks).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getDeck(id: string): Promise<Deck | undefined> {
  const decks = await readAll();
  return decks[id];
}

export async function saveDeck(deck: Deck): Promise<void> {
  const decks = await readAll();
  decks[deck.id] = { ...deck, updatedAt: new Date().toISOString() };
  await writeAll(decks);
}

export async function deleteDeck(id: string): Promise<void> {
  const decks = await readAll();
  delete decks[id];
  await writeAll(decks);
}

/**
 * A template declares which layers it uses (docs/SPEC-VENNMEET.md,
 * "Templates"); a template spanning both layers (One to one, Client
 * meeting, Negotiation) produces one deck per layer, since Deck itself
 * feeds exactly one. `layersOverride` is for Blank, whose layers are
 * "chosen at start" rather than fixed by the template.
 */
export function createDecksFromTemplate(template: Template, layersOverride?: Visibility[]): Deck[] {
  const layers = layersOverride ?? template.layers;
  const now = new Date().toISOString();

  return layers.map((visibility) => ({
    id: genId(),
    name: template.name,
    template: template.id,
    visibility,
    sections: template.sections
      .filter((s) => s.visibility === visibility)
      .map((s) => ({
        id: genId(),
        title: s.title,
        cards: s.cards.map(withId),
      })),
    createdAt: now,
    updatedAt: now,
  }));
}

export function exportDeckJson(deck: Deck): string {
  return JSON.stringify(deck, null, 2);
}

/** An import that can't be used, with what's wrong in plain words. */
export class DeckImportError extends Error {}

const PRIVATE_KINDS = ["phrase", "list", "checklist", "number", "note", "goal"] as const;

function text(v: unknown, where: string, required = true): string {
  if (typeof v === "string") return v;
  if (v === undefined && !required) return "";
  throw new DeckImportError(`${where} must be text`);
}

function lines(v: unknown, where: string): string[] {
  if (!Array.isArray(v) || v.some((l) => typeof l !== "string")) throw new DeckImportError(`${where} must be a list of text lines`);
  return v as string[];
}

/** One card, checked field by field. Ids are always fresh. */
function importCard(c: unknown, where: string): Card {
  if (!c || typeof c !== "object") throw new DeckImportError(`${where} is not a card`);
  const card = c as Record<string, unknown>;
  const id = genId();
  switch (card.kind) {
    case "phrase":
      return { id, kind: "phrase", ...(card.title !== undefined ? { title: text(card.title, `${where} title`) } : {}), text: text(card.text, `${where} text`) };
    case "list":
      return { id, kind: "list", title: text(card.title, `${where} title`), lines: lines(card.lines, `${where} lines`) };
    case "checklist": {
      if (!Array.isArray(card.items)) throw new DeckImportError(`${where} items must be a list`);
      const items = card.items.map((it, i) =>
        typeof it === "string"
          ? { text: it, done: false }
          : { text: text((it as Record<string, unknown>)?.text, `${where} item ${i + 1}`), done: (it as Record<string, unknown>)?.done === true },
      );
      return { id, kind: "checklist", title: text(card.title, `${where} title`), items };
    }
    case "number":
      return {
        id,
        kind: "number",
        title: text(card.title, `${where} title`),
        value: text(card.value, `${where} value`),
        ...(card.spoken !== undefined ? { spoken: text(card.spoken, `${where} spoken`) } : {}),
      };
    case "note":
      return { id, kind: "note", title: text(card.title, `${where} title`), text: text(card.text, `${where} text`) };
    case "goal":
      return {
        id,
        kind: "goal",
        title: text(card.title, `${where} title`),
        want: text(card.want, `${where} want`),
        ...(card.walkAway !== undefined ? { walkAway: text(card.walkAway, `${where} walkAway`) } : {}),
      };
    default:
      throw new DeckImportError(`${where} has kind "${String(card.kind)}" — use one of: ${PRIVATE_KINDS.join(", ")}`);
  }
}

/**
 * Imports a deck file: one exported from this editor, or one written
 * by hand (or by an assistant) in the same shape. Checked strictly — a
 * file that won't render is refused with what's wrong, never saved
 * half-broken. Missing housekeeping fields get defaults (a private
 * deck, template "imported"), and every id is fresh, so importing the
 * same file twice never collides with an existing deck.
 */
export function importDeckJson(json: string): Deck {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    throw new DeckImportError(`This isn't valid JSON (${err instanceof Error ? err.message : String(err)})`);
  }
  if (!parsed || typeof parsed !== "object") throw new DeckImportError("The file must contain one deck object");
  const d = parsed as Record<string, unknown>;
  if (typeof d.name !== "string" || !d.name.trim()) throw new DeckImportError('The deck needs a "name"');
  if (!Array.isArray(d.sections) || d.sections.length === 0) throw new DeckImportError('The deck needs "sections", with at least one');
  const visibility = d.visibility === undefined ? "private" : d.visibility;
  if (visibility !== "private" && visibility !== "shared") throw new DeckImportError('"visibility" must be "private" or "shared"');

  const sections = d.sections.map((raw, si) => {
    const section = raw as Record<string, unknown>;
    const where = `Section ${si + 1}`;
    if (!section || typeof section.title !== "string" || !section.title.trim()) throw new DeckImportError(`${where} needs a "title"`);
    if (!Array.isArray(section.cards)) throw new DeckImportError(`${where} ("${section.title}") needs "cards"`);
    return { id: genId(), title: section.title, cards: section.cards.map((c, ci) => importCard(c, `${where} ("${section.title}"), card ${ci + 1}`)) };
  });

  const now = new Date().toISOString();
  return {
    id: genId(),
    name: d.name,
    template: typeof d.template === "string" ? d.template : "imported",
    visibility,
    sections,
    ...(d.debrief && typeof d.debrief === "object" ? { debrief: d.debrief as Deck["debrief"] } : {}),
    createdAt: now,
    updatedAt: now,
  };
}

/** Makes this deck the one the layer shows on the next call. */
export async function selectDeckForCalls(id: string): Promise<void> {
  await chrome.storage.local.set({ "venn.selectedDeckId": id });
}
