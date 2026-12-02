import { noteSegments, type NoteCard, type StageObject } from "@realia/shared";

// The pieces of the lesson that are drawn in two places — the live
// lesson (teacher panel, stage) and the editor's previews — drawn by
// these functions in both, so what the teacher approves is exactly
// what appears. Text only, never HTML.

/** The part of `document` these functions use, so they can be tested without a browser. */
export interface DocLike {
  createElement(tag: string): HTMLElement;
  createTextNode(text: string): Text;
}

/** Notes colours. Blue: what she says aloud. Amber: the answer. Never red or green — nothing here is right or wrong. */
export const NOTES_CSS = `
  .co-notes { display: flex; flex-direction: column; gap: 10px; }
  .co-note-card { border-radius: 8px; background: rgba(255,255,255,0.06); padding: 8px 10px; }
  .co-note-title { font-size: 11px; font-weight: 600; color: #9a9a9a; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 4px; }
  .co-note-line { margin: 0 0 4px; font-size: 14px; line-height: 1.45; color: #f2f2f2; white-space: pre-wrap; }
  .co-note-line:last-child { margin-bottom: 0; }
  .co-say { color: #8fd0ff; font-weight: 650; }
  .co-answer { color: #ffc46b; font-weight: 700; }
  .co-flag { color: #ffc46b; font-weight: 700; font-style: italic; }
`;

/** One line of a notes card: spoken parts in .co-say, the answer in .co-answer, any ⚑ marker in .co-flag. */
function fillLine(doc: DocLike, el: HTMLElement, segments: ReturnType<typeof noteSegments>[number]) {
  for (const seg of segments) {
    const parts = seg.text.split(/(⚑[^⚑]*$)/);
    for (const part of parts) {
      if (!part) continue;
      const flag = part.startsWith("⚑");
      if (!flag && !seg.spoken && !seg.answer) {
        el.appendChild(doc.createTextNode(part));
        continue;
      }
      const span = doc.createElement("span");
      span.className = flag ? "co-flag" : seg.answer ? "co-answer" : "co-say";
      span.textContent = part;
      el.appendChild(span);
    }
  }
}

/** A stage's notes, as the teacher panel shows them — and the editor's preview. */
export function renderNotes(doc: DocLike, notes: NoteCard[]): HTMLElement {
  const box = doc.createElement("div");
  box.className = "co-notes";
  for (const card of notes) {
    const cardEl = doc.createElement("div");
    cardEl.className = "co-note-card";
    const title = doc.createElement("div");
    title.className = "co-note-title";
    title.textContent = card.title;
    cardEl.appendChild(title);
    noteSegments(card).forEach((segments) => {
      const p = doc.createElement("p");
      p.className = "co-note-line";
      fillLine(doc, p, segments);
      cardEl.appendChild(p);
    });
    box.appendChild(cardEl);
  }
  return box;
}

/** The content of a read-only text object on the stage: a gap text's [n] become gap marks; a slide line is plain. */
export function fillTextObject(doc: DocLike, el: HTMLElement, obj: Pick<StageObject, "label" | "variant">) {
  if (obj.variant === "heading" || obj.variant === "subheading" || obj.variant === "line") {
    el.appendChild(doc.createTextNode(obj.label));
    return;
  }
  obj.label.split(/\[(\d+)\]/).forEach((part, i) => {
    if (i % 2 === 0) {
      if (part) el.appendChild(doc.createTextNode(part));
      return;
    }
    const mark = doc.createElement("span");
    mark.className = "co-gap-mark";
    mark.textContent = part;
    el.appendChild(mark);
  });
}
