import { FLAG_CHECK, FLAG_NOT_IN_PDF, type LessonPack, type NoteCard, type PackItem, type SlideContent } from "@realia/shared";

// The lesson editor's operations, free of the DOM: each takes a pack
// and returns a new one, and each mark button is a pure function of
// (text, selection). The editor screen only wires them to buttons.

// --- Stages. ---

function withItems(pack: LessonPack, items: PackItem[]): LessonPack {
  return { ...pack, items };
}

/** Moves stage `from` so it ends up at index `to`. */
export function moveStage(pack: LessonPack, from: number, to: number): LessonPack {
  if (from === to || from < 0 || to < 0 || from >= pack.items.length || to >= pack.items.length) return pack;
  const items = [...pack.items];
  const [moved] = items.splice(from, 1);
  items.splice(to, 0, moved);
  return withItems(pack, items);
}

/** Moves stage `from` to just after stage `after` (-1 = to the start). */
export function moveStageAfter(pack: LessonPack, from: number, after: number): LessonPack {
  const target = after < from ? after + 1 : after;
  return moveStage(pack, from, Math.max(0, target));
}

/** An item id not yet used in the pack, from a base. */
export function freeItemId(pack: LessonPack, base: string): string {
  const taken = new Set(pack.items.map((i) => i.id));
  const stem = base.replace(/[^a-z0-9_-]/g, "-").slice(0, 40) || "stage";
  if (!taken.has(stem)) return stem;
  for (let n = 2; ; n++) if (!taken.has(`${stem}-${n}`)) return `${stem}-${n}`;
}

export function duplicateStage(pack: LessonPack, index: number): LessonPack {
  const item = pack.items[index];
  if (!item) return pack;
  const copy: PackItem = structuredClone(item);
  copy.id = freeItemId(pack, `${item.id}-copy`);
  const items = [...pack.items];
  items.splice(index + 1, 0, copy);
  return withItems(pack, items);
}

export function deleteStage(pack: LessonPack, index: number): LessonPack {
  return withItems(pack, pack.items.filter((_, i) => i !== index));
}

function insertAfter(pack: LessonPack, after: number, item: PackItem): LessonPack {
  const items = [...pack.items];
  items.splice(after + 1, 0, item);
  return withItems(pack, items);
}

export function addTalkStage(pack: LessonPack, after: number, title = "Talk"): LessonPack {
  return insertAfter(pack, after, { id: freeItemId(pack, "talk"), kind: "talk", prompt: title, pairs: [], notes: [{ title: "Say", lines: [""] }] });
}

export function addSlideStage(pack: LessonPack, after: number, title = "New slide"): LessonPack {
  return insertAfter(pack, after, {
    id: freeItemId(pack, "slide"),
    kind: "slide",
    prompt: title,
    pairs: [],
    slide: { heading: title, lines: ["First line"] },
  });
}

/**
 * Adds the gap items of a compiled paste (the paste door's own
 * compiler) after stage `after`, renaming their ids so nothing clashes
 * with the lesson's own objects and zones.
 */
export function addPastedStages(pack: LessonPack, after: number, pasted: LessonPack): LessonPack {
  const taken = new Set([...pack.items.map((i) => i.id), ...pack.draggables.map((d) => d.id), ...pack.zones.map((z) => z.id)]);
  let n = 1;
  while ([...taken].some((id) => id.startsWith(`add${n}-`))) n++;
  const p = `add${n}-`;
  const items = pasted.items.map((item) => ({
    ...item,
    id: `${p}${item.id}`,
    pairs: item.pairs.map((pair) => ({ objectId: `${p}${pair.objectId}`, zoneId: `${p}${pair.zoneId}` })),
    ...(item.distractors ? { distractors: item.distractors.map((d) => `${p}${d}`) } : {}),
  }));
  const merged: LessonPack = {
    ...pack,
    draggables: [...pack.draggables, ...pasted.draggables.map((d) => ({ ...d, id: `${p}${d.id}` }))],
    zones: [...pack.zones, ...pasted.zones.map((z) => ({ ...z, id: `${p}${z.id}` }))],
  };
  const list = [...merged.items];
  list.splice(after + 1, 0, ...items);
  return withItems(merged, list);
}

export function setStage(pack: LessonPack, index: number, patch: Partial<Pick<PackItem, "prompt" | "notes" | "slide" | "minutes">>): LessonPack {
  return withItems(
    pack,
    pack.items.map((item, i) => {
      if (i !== index) return item;
      const next: PackItem = { ...item, ...patch };
      if (patch.minutes === undefined && "minutes" in patch) delete next.minutes;
      return next;
    }),
  );
}

/** Notes as the editor shows them: one textarea per card, a line per line. */
export function linesToText(lines: string[]): string {
  return lines.join("\n");
}
export function textToLines(text: string): string[] {
  return text.replace(/\r\n?/g, "\n").split("\n");
}

/** Trailing empty lines and empty cards are editing leftovers, not content: dropped before validating or saving. */
export function tidyNotes(notes: NoteCard[]): NoteCard[] {
  return notes
    .map((c) => {
      const lines = [...c.lines];
      while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();
      return { title: c.title.trim() || "Notes", lines };
    })
    .filter((c) => c.lines.length > 0);
}

export function tidySlide(slide: SlideContent): SlideContent {
  const sub = slide.subheading?.trim();
  return { heading: slide.heading.trim(), ...(sub ? { subheading: sub } : {}), lines: slide.lines.map((l) => l.trim()).filter(Boolean) };
}

// --- The mark buttons. Each is a pure function of the text and the selection. ---

export interface Edit {
  text: string;
  selStart: number;
  selEnd: number;
}
export type MarkResult = { ok: true; edit: Edit } | { ok: false; reason: string };

const QUOTE_RE = /["“”]/;

function lineBounds(text: string, at: number): { start: number; end: number } {
  const start = text.lastIndexOf("\n", at - 1) + 1;
  const nl = text.indexOf("\n", at);
  return { start, end: nl < 0 ? text.length : nl };
}

/** Say: wraps the selection in quotes — what she says aloud, shown blue. */
export function markSay(text: string, selStart: number, selEnd: number): MarkResult {
  const sel = text.slice(selStart, selEnd);
  if (!sel.trim()) return { ok: false, reason: "Select the words she says first." };
  if (QUOTE_RE.test(sel)) return { ok: false, reason: "That already holds a quote — Unmark it first." };
  if (sel.includes("\n")) return { ok: false, reason: "Mark one line at a time." };
  const { start, end } = lineBounds(text, selStart);
  if (text.slice(start, end).indexOf("→") >= 0 && selEnd > start + text.slice(start, end).indexOf("→")) {
    return { ok: false, reason: "That's part of the answer (after →), which is never said aloud." };
  }
  // Keep the spaces outside the quotes.
  const lead = sel.length - sel.trimStart().length;
  const trail = sel.length - sel.trimEnd().length;
  const a = selStart + lead;
  const b = selEnd - trail;
  const next = `${text.slice(0, a)}"${text.slice(a, b)}"${text.slice(b)}`;
  return { ok: true, edit: { text: next, selStart: a, selEnd: b + 2 } };
}

/** Answer: puts → before the selection, which must run to the end of its line — the answer, shown amber. */
export function markAnswer(text: string, selStart: number, selEnd: number): MarkResult {
  const sel = text.slice(selStart, selEnd);
  if (!sel.trim()) return { ok: false, reason: "Select the answer first." };
  if (sel.includes("\n")) return { ok: false, reason: "Mark one line at a time." };
  const { start, end } = lineBounds(text, selStart);
  if (text.slice(selEnd, end).trim() !== "") return { ok: false, reason: "An answer runs to the end of its line — select through to the end." };
  if (text.slice(start, end).includes("→")) return { ok: false, reason: "This line already has an answer (→)." };
  const lead = sel.length - sel.trimStart().length;
  const a = selStart + lead;
  const before = text.slice(0, a).replace(/[ \t]+$/, "");
  const sep = before.length > start ? " → " : "→ ";
  const next = `${before}${sep}${text.slice(a)}`;
  const at = before.length + sep.length;
  return { ok: true, edit: { text: next, selStart: at, selEnd: at + (selEnd - a) } };
}

/** Unmark: removes the quotes around the cursor, or the → on its line if the cursor is in the answer. */
export function unmark(text: string, cursor: number): MarkResult {
  const { start, end } = lineBounds(text, cursor);
  const line = text.slice(start, end);
  const at = cursor - start;
  const arrow = line.indexOf("→");
  if (arrow >= 0 && at > arrow) {
    const nextLine = `${line.slice(0, arrow).replace(/[ \t]+$/, "")} ${line.slice(arrow + 1).replace(/^[ \t]+/, "")}`;
    const next = text.slice(0, start) + nextLine + text.slice(end);
    return { ok: true, edit: { text: next, selStart: start, selEnd: start } };
  }
  // The quoted span the cursor is in.
  let open = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (open < 0 && (ch === '"' || ch === "“")) open = i;
    else if (open >= 0 && (ch === '"' || ch === "”")) {
      if (at >= open && at <= i + 1) {
        const nextLine = line.slice(0, open) + line.slice(open + 1, i) + line.slice(i + 1);
        const next = text.slice(0, start) + nextLine + text.slice(end);
        return { ok: true, edit: { text: next, selStart: start + open, selEnd: start + i - 1 } };
      }
      open = -1;
    }
  }
  return { ok: false, reason: "Put the cursor inside a quote or an answer to unmark it." };
}

/** Confirm: removes the ⚑ marker from the cursor's line — she has checked it. */
export function confirmFlag(text: string, cursor: number): MarkResult {
  const { start, end } = lineBounds(text, cursor);
  const line = text.slice(start, end);
  for (const flag of [FLAG_CHECK, FLAG_NOT_IN_PDF]) {
    const i = line.lastIndexOf(flag);
    if (i >= 0) {
      const nextLine = (line.slice(0, i) + line.slice(i + flag.length)).replace(/[ \t]+$/, "");
      const next = text.slice(0, start) + nextLine + text.slice(end);
      return { ok: true, edit: { text: next, selStart: start + nextLine.length, selEnd: start + nextLine.length } };
    }
  }
  return { ok: false, reason: "There's no ⚑ on this line." };
}
