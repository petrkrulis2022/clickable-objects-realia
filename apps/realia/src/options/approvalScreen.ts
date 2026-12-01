import {
  countFlags,
  describeFlags,
  teacherLesson,
  unbalancedLines,
  validatePack,
  type LessonPack,
  type NoteCard,
  type PackItem,
} from "@realia/shared";
import { setSelectedPackId } from "../content/pack";
import { NOTES_CSS, renderNotes } from "../shared/render";
import { lessonToken, recordCardAudio, regenerateActivity, savePack, type DraftLesson, type LessonBrief } from "./api";
import { renderServiceError } from "./errors";
import {
  addPastedStages,
  addSlideStage,
  addTalkStage,
  confirmFlag,
  deleteStage,
  duplicateStage,
  linesToText,
  markAnswer,
  markSay,
  moveStage,
  moveStageAfter,
  setStage,
  textToLines,
  tidyNotes,
  tidySlide,
  unmark,
  type MarkResult,
} from "./lessonEdit";
import { renderMarkdown } from "./markdown";
import { compilePaste, lineForPicker, parsePaste, pickAnswer, unansweredGaps, type PasteDraft } from "./pasteDoor";
import { renderStagePreview } from "./preview";

// The one review screen (docs/PRD.md, "11." and "12."), grown into the
// lesson editor (docs/PRD.md, "17."): every door ends here, and so does
// re-opening a saved lesson. Every stage laid out as it will appear,
// with its answer key, and her notes for it: what she says (blue) and
// the answers (amber). She can reorder, add, duplicate and delete
// stages and edit notes and slides — no JSON anywhere. Approve stays
// blocked while any ⚑ is left: an unchecked answer is one the relay
// would mark her student wrong by.

export type Review =
  | { origin: "generated"; draft: DraftLesson; brief: LessonBrief }
  | { origin: "pasted"; paste: PasteDraft; packId: string; translationLang: string }
  /** Drafted from her own lesson plan: her words, structure added, lines checked against her text. */
  | { origin: "lesson-plan"; pack: LessonPack; unchecked: boolean }
  /** A lesson file she downloaded earlier (her backup), opened again. */
  | { origin: "lesson-file"; pack: LessonPack }
  /** A saved lesson, re-opened from My lessons: saving keeps its link. */
  | { origin: "saved"; pack: LessonPack };

export interface ApprovalHandlers {
  onApproved: (result: { pack: LessonPack; voiced: number; silent: number; reason?: string }) => void;
  onDiscard: () => void;
}

const KIND_NAMES: Record<string, string> = {
  place: "Place",
  sort: "Sort",
  gap: "Gaps",
  match: "Match",
  infogap: "Info gap",
  slide: "Slide",
  talk: "Talk",
};

function h<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/** A plain container holding `children`. */
function wrap(...children: Node[]): HTMLDivElement {
  const d = h("div");
  d.append(...children);
  return d;
}

function button(text: string, className: string, onClick: () => void, title = ""): HTMLButtonElement {
  const b = h("button", className, text);
  b.type = "button";
  if (title) b.title = title;
  b.addEventListener("click", onClick);
  return b;
}

/** The answers the relay will accept for one activity — the same key the teacher panel gets, built by the same function. */
function answerKey(pack: LessonPack, itemIndex: number): HTMLElement {
  const item = teacherLesson(pack).items[itemIndex];
  const list = h("ul", "co-key-list");
  for (const line of item.key) list.appendChild(h("li", "", line));
  if (item.wrong.length) list.appendChild(h("li", "co-key-wrong", `wrong everywhere: ${item.wrong.join(", ")}`));
  return list;
}

/** "Not an error" notes: a gap that takes more than one answer, an answer that fits more than one gap. */
function multiAnswerNotes(pack: LessonPack, itemIndex: number): string[] {
  const item = pack.items[itemIndex];
  const label = new Map(pack.draggables.map((d) => [d.id, d.label]));
  const zone = new Map(pack.zones.map((z) => [z.id, z.label]));
  const byZone = new Map<string, Set<string>>();
  const byLabel = new Map<string, Set<string>>();
  for (const p of item.pairs) {
    const l = label.get(p.objectId) ?? p.objectId;
    const z = zone.get(p.zoneId) ?? p.zoneId;
    byZone.set(z, (byZone.get(z) ?? new Set()).add(l));
    byLabel.set(l, (byLabel.get(l) ?? new Set()).add(z));
  }
  const gap = (z: string) => (item.kind === "gap" ? `[${z}]` : `“${z}”`);
  const notes: string[] = [];
  for (const [z, ls] of byZone) if (ls.size > 1) notes.push(`${gap(z)} accepts ${[...ls].join(" or ")}.`);
  for (const [l, zs] of byLabel) if (zs.size > 1) notes.push(`“${l}” is right in ${[...zs].map(gap).join(" and ")}.`);
  return notes;
}

/** The pack as it will be saved: editing leftovers (empty lines, empty cards) dropped. */
function tidy(pack: LessonPack): LessonPack {
  return {
    ...pack,
    items: pack.items.map((item): PackItem => {
      const next: PackItem = { ...item };
      if (item.notes) {
        const notes = tidyNotes(item.notes);
        if (notes.length) next.notes = notes;
        else delete next.notes;
      }
      if (item.slide) next.slide = tidySlide(item.slide);
      return next;
    }),
  };
}

let stylesAdded = false;
function addNotesStyles() {
  if (stylesAdded) return;
  stylesAdded = true;
  const style = document.createElement("style");
  style.textContent = NOTES_CSS;
  document.head.appendChild(style);
}

export function mountApprovalScreen(root: HTMLElement, review: Review, audioAvailable: boolean, handlers: ApprovalHandlers): void {
  addNotesStyles();
  const generated = review.origin === "generated" ? review : null;
  let paste = review.origin === "pasted" ? review.paste : null;
  const asksForAnswers = paste ? unansweredGaps(paste).length > 0 : false;
  let pack: LessonPack | null =
    review.origin === "generated" ? review.draft.pack : review.origin === "pasted" ? null : structuredClone(review.pack);
  /** Stage ids the model generated — the only ones "regenerate" applies to. */
  const generatedIds = new Set(generated ? generated.draft.pack.items.map((i) => i.id) : []);
  let compileErrors: string[] = [];
  let busy = false;

  function recompile() {
    if (review.origin !== "pasted" || !paste) return;
    if (unansweredGaps(paste).length > 0) {
      pack = null;
      compileErrors = [];
      return;
    }
    const result = compilePaste(paste, { packId: review.packId, translationLang: review.translationLang });
    pack = result.ok ? result.pack : null;
    compileErrors = result.ok ? [] : result.errors;
  }

  function renderPicker(draft: PasteDraft): HTMLElement {
    const section = h("section", "co-picker");
    const left = unansweredGaps(draft).length;
    section.append(
      h("h3", "", "Pick each gap's answer"),
      h("p", "co-draft-hint", left ? `${left} gap(s) left. One tap per gap; tap another word to change it. Nothing is guessed for you.` : "Every gap has its answer. Tap another word to change one."),
    );
    draft.lines.forEach((line, li) => {
      const row = h("div", "co-picker-line");
      const sentence = h("p", "co-picker-sentence");
      for (const part of lineForPicker(line, draft.bank)) {
        if (typeof part === "string") sentence.appendChild(document.createTextNode(part));
        else sentence.appendChild(h("span", part.answer ? "co-picker-gap co-filled" : "co-picker-gap", part.answer ?? `(${part.gap + 1})`));
      }
      row.appendChild(sentence);
      line.gaps.forEach((g, gi) => {
        const choices = h("div", "co-picker-choices");
        if (line.gaps.length > 1) choices.appendChild(h("span", "co-picker-label", `(${gi + 1})`));
        for (const entry of draft.bank) {
          const chosen = g.answers?.[0] === entry.key;
          const b = h("button", chosen ? "co-chip co-chosen" : "co-chip", entry.text);
          b.addEventListener("click", () => {
            paste = pickAnswer(paste!, li, gi, entry.key);
            recompile();
            render();
          });
          choices.appendChild(b);
        }
        row.appendChild(choices);
      });
      section.appendChild(row);
    });
    return section;
  }

  // --- The approve bar: flags and problems, kept live while she types. ---

  const flagbar = h("div", "co-flagbar");
  const status = h("div", "co-draft-status");
  status.id = "co-approval-status";
  const approve = h("button", "co-draft-btn co-draft-btn-primary", review.origin === "saved" ? "Save changes" : "Approve — use this lesson");
  const download = h("button", "co-draft-btn", "Download lesson file");

  function refreshGate() {
    if (!pack) {
      approve.disabled = true;
      download.disabled = true;
      flagbar.hidden = true;
      return;
    }
    const current = tidy(pack);
    const flags = countFlags(current);
    const problems = validatePack(current, { allowFlags: true });
    const left = describeFlags(flags);
    flagbar.hidden = false;
    flagbar.className = left || problems.length ? "co-flagbar" : "co-flagbar co-clear";
    flagbar.replaceChildren();
    if (left) {
      flagbar.append(
        h("strong", "", `Still to check: ${left}. `),
        document.createTextNode("Put the cursor on a ⚑ line, check it, and press Confirm — or edit the line. Approve unlocks when none are left."),
      );
    } else if (!problems.length) {
      flagbar.textContent = "Nothing left to check.";
    }
    if (problems.length) {
      const list = h("ul");
      for (const p of problems.slice(0, 8)) list.appendChild(h("li", "", p));
      flagbar.append(h("p", "", "This can't be saved yet:"), list);
    }
    approve.disabled = busy || !!left || problems.length > 0;
    download.disabled = busy || !!left || problems.length > 0;
  }

  // --- One stage. ---

  function renderStage(current: LessonPack, i: number): HTMLElement {
    const item = current.items[i];
    const card = h("article", "co-activity");
    const head = h("div", "co-activity-head");
    head.append(
      h("span", "co-activity-num", String(i + 1)),
      h("span", `co-kind co-kind-${item.kind}`, KIND_NAMES[item.kind] ?? item.kind),
      h("span", "co-activity-source", item.source ?? ""),
    );

    // Order and structure.
    const tools = h("div", "co-stage-tools");
    const up = button("↑", "co-icon-btn", () => change(moveStage(current, i, i - 1)), "Move up");
    const down = button("↓", "co-icon-btn", () => change(moveStage(current, i, i + 1)), "Move down");
    up.disabled = busy || i === 0;
    down.disabled = busy || i === current.items.length - 1;
    const moveAfter = h("select");
    moveAfter.title = "Move after…";
    moveAfter.append(h("option", "", "Move after…"), Object.assign(h("option", "", "— to the start"), { value: "-1" }));
    current.items.forEach((other, k) => {
      if (k !== i) moveAfter.appendChild(Object.assign(h("option", "", `${k + 1}. ${other.prompt.slice(0, 40)}`), { value: String(k) }));
    });
    moveAfter.addEventListener("change", () => {
      if (moveAfter.value !== "Move after…") change(moveStageAfter(current, i, Number(moveAfter.value)));
    });
    const dup = button("Duplicate", "co-icon-btn", () => change(duplicateStage(current, i)));
    const del = button("Delete", "co-icon-btn", () => {
      if (current.items.length === 1) return alert("A lesson needs at least one stage.");
      if (confirm(`Delete stage ${i + 1}?`)) change(deleteStage(current, i));
    });
    tools.append(up, down, moveAfter, dup, del);
    if (generated && generatedIds.has(item.id) && item.kind !== "slide" && item.kind !== "talk") {
      const regen = button("Regenerate", "co-icon-btn", () => void regenerate(item.id, regen));
      regen.disabled = busy;
      tools.appendChild(regen);
    }
    head.appendChild(tools);
    card.appendChild(head);

    // The stage's name and planned minutes (the plan strip shows both).
    const fields = h("div", "co-stage-fields");
    const isText = item.kind === "slide" || item.kind === "talk";
    const name = h("input");
    name.value = item.prompt;
    name.placeholder = "Stage name, for your plan strip";
    name.disabled = !isText; // a gap's or sort's prompt is the activity itself
    name.addEventListener("input", () => update(setStage(pack!, i, { prompt: name.value })));
    const minutes = h("input");
    minutes.type = "number";
    minutes.min = "0";
    minutes.max = "90";
    minutes.step = "0.5";
    minutes.placeholder = "min";
    minutes.title = "Planned minutes (optional)";
    minutes.value = item.minutes !== undefined ? String(item.minutes) : "";
    minutes.addEventListener("input", () => {
      const v = Number(minutes.value);
      update(setStage(pack!, i, { minutes: minutes.value.trim() && v > 0 ? v : undefined }));
    });
    fields.append(name, minutes);
    card.appendChild(fields);

    // What the student sees.
    if (item.kind === "talk") {
      card.appendChild(h("p", "co-talk-note", "The student sees an empty stage and you."));
    } else if (item.kind === "slide") {
      const split = h("div", "co-split");
      const editor = h("div", "co-slide-edit");
      const heading = h("input");
      heading.value = item.slide?.heading ?? "";
      heading.placeholder = "Heading";
      const sub = h("input");
      sub.value = item.slide?.subheading ?? "";
      sub.placeholder = "Subheading (optional)";
      const lines = h("textarea");
      lines.rows = 8;
      lines.value = linesToText(item.slide?.lines ?? []);
      lines.placeholder = "One line per row, up to 8. Gaps as ___ — never the answers.";
      const previewBox = h("div");
      const slideChanged = () => {
        update(setStage(pack!, i, { slide: { heading: heading.value, subheading: sub.value, lines: textToLines(lines.value) } }));
        previewBox.replaceChildren(renderStagePreview(tidy(pack!), i));
      };
      for (const el of [heading, sub, lines]) el.addEventListener("input", slideChanged);
      attachMarkTarget(lines, () => slideChanged());
      editor.append(h("h4", "", "Slide — the student sees this"), heading, sub, lines, markRow(["confirm"]));
      previewBox.appendChild(renderStagePreview(tidy(current), i));
      split.append(editor, wrap(h("h4", "", "Preview — as on the stage"), previewBox));
      card.appendChild(split);
    } else {
      card.append(h("p", "co-activity-prompt", item.prompt), renderStagePreview(current, i));
      const key = h("div", "co-activity-key");
      key.append(h("span", "co-key-title", "Answer key"), answerKey(current, i));
      for (const note of multiAnswerNotes(current, i)) key.appendChild(h("p", "co-activity-feedback", `Not an error: ${note}`));
      if (item.feedback) key.appendChild(h("p", "co-activity-feedback", `On a correct drop: “${item.feedback}”`));
      card.appendChild(key);
    }

    card.appendChild(renderNotesEditor(i, item.notes ?? []));
    return card;
  }

  // --- Notes: one card per textarea, mark buttons on the selection, a live preview in the panel's own colours. ---

  /** The text field the mark buttons act on: the last one she was in. */
  let markTarget: { el: HTMLTextAreaElement | HTMLInputElement; commit: () => void; msg?: HTMLElement } | null = null;

  function attachMarkTarget(el: HTMLTextAreaElement | HTMLInputElement, commit: () => void, msg?: HTMLElement) {
    el.addEventListener("focus", () => (markTarget = { el, commit, msg }));
  }

  function applyMark(fn: (text: string, s: number, e: number) => MarkResult, fallbackMsg: HTMLElement) {
    if (!markTarget) {
      fallbackMsg.textContent = "Click into a notes card first, then select the words.";
      return;
    }
    const { el, commit } = markTarget;
    const msg = markTarget.msg ?? fallbackMsg;
    const result = fn(el.value, el.selectionStart ?? 0, el.selectionEnd ?? 0);
    if (!result.ok) {
      msg.textContent = result.reason;
      return;
    }
    msg.textContent = "";
    el.value = result.edit.text;
    commit();
    el.focus();
    el.setSelectionRange(result.edit.selStart, result.edit.selEnd);
  }

  function markRow(which: Array<"say" | "answer" | "unmark" | "confirm">): HTMLElement {
    const row = h("div", "co-mark-row");
    const msg = h("span", "co-mark-msg");
    const all = {
      say: button("Say", "co-icon-btn co-mark-say", () => applyMark(markSay, msg), "Wrap the selected words in quotes: what you say aloud (blue)"),
      answer: button("Answer", "co-icon-btn co-mark-answer", () => applyMark(markAnswer, msg), "Put → before the selection: the answer (amber)"),
      unmark: button("Unmark", "co-icon-btn", () => applyMark((t, s) => unmark(t, s), msg), "Remove the quote or → at the cursor"),
      confirm: button("Confirm ⚑", "co-icon-btn", () => applyMark((t, s) => confirmFlag(t, s), msg), "You've checked this line: remove its ⚑"),
    };
    for (const w of which) row.appendChild(all[w]);
    row.appendChild(msg);
    // Keep the textarea's selection when a button is pressed.
    row.addEventListener("mousedown", (e) => {
      if ((e.target as HTMLElement).tagName === "BUTTON") e.preventDefault();
    });
    return row;
  }

  function renderNotesEditor(i: number, initial: NoteCard[]): HTMLElement {
    const section = h("div", "co-notes-edit");
    const split = h("div", "co-split");
    const editors = h("div");
    const preview = h("div", "co-notes-preview");
    const warnings = h("div", "co-mark-msg");
    let notes: NoteCard[] = structuredClone(initial);

    const refreshPreview = () => {
      const shown = tidyNotes(notes);
      preview.replaceChildren(shown.length ? renderNotes(document, shown) : h("p", "co-talk-note", "No notes for this stage."));
      const broken = shown.flatMap((c) => unbalancedLines(c).map((n) => `“${c.title}” shows plain: a quote isn't closed on line ${n}.`));
      warnings.textContent = broken.join(" ");
    };
    const commit = () => {
      update(setStage(pack!, i, { notes }));
      refreshPreview();
    };

    const draw = () => {
      editors.replaceChildren();
      notes.forEach((card, c) => {
        const box = h("div", "co-note-edit-card");
        const title = h("input");
        title.value = card.title;
        title.placeholder = "Card title, e.g. Lead-in — say this";
        title.addEventListener("input", () => {
          notes[c] = { ...notes[c], title: title.value };
          commit();
        });
        const lines = h("textarea");
        lines.value = linesToText(card.lines);
        lines.placeholder = 'One line per row. Select words and press Say for "what you say", Answer for → the answer.';
        lines.rows = Math.min(14, Math.max(4, card.lines.length + 1));
        const sync = () => {
          notes[c] = { ...notes[c], lines: textToLines(lines.value) };
          commit();
        };
        lines.addEventListener("input", sync);
        const rowMsg = h("span", "co-mark-msg");
        attachMarkTarget(lines, sync, rowMsg);
        const removeCard = button("Delete card", "co-icon-btn", () => {
          notes = notes.filter((_, k) => k !== c);
          commit();
          draw();
        });
        const row = markRow(["say", "answer", "unmark", "confirm"]);
        row.insertBefore(removeCard, row.lastChild);
        box.append(title, lines, row, rowMsg);
        editors.appendChild(box);
      });
      editors.appendChild(
        button("+ Notes card", "co-icon-btn", () => {
          notes = [...notes, { title: "", lines: [""] }];
          commit();
          draw();
        }),
      );
    };

    draw();
    refreshPreview();
    split.append(wrap(h("h4", "", "Your notes — only you see these"), editors), wrap(h("h4", "", "Preview — as on your panel"), preview, warnings));
    section.appendChild(split);
    return section;
  }

  // --- Adding stages. ---

  function renderAddRow(current: LessonPack): HTMLElement {
    const wrap = h("div");
    const row = h("div", "co-add-row");
    const last = current.items.length - 1;
    const pasteBox = h("div", "co-add-paste");
    pasteBox.hidden = true;
    const pasteInput = h("textarea");
    pasteInput.placeholder = "1. You [mustn't] smoke here.\n---\nmustn't | don't have to | can | will";
    const pasteMsg = h("div", "co-mark-msg");
    const pasteAdd = button("Add these gap stages", "co-draft-btn co-small", () => {
      const parsed = parsePaste(pasteInput.value);
      if (!parsed.ok) return void (pasteMsg.textContent = parsed.errors.join(" "));
      if (unansweredGaps(parsed.draft).length) return void (pasteMsg.textContent = "Mark each answer in [brackets] here.");
      const compiled = compilePaste(parsed.draft, { packId: current.id, translationLang: current.translationLang });
      if (!compiled.ok) return void (pasteMsg.textContent = compiled.errors.join(" "));
      change(addPastedStages(pack!, last, compiled.pack));
    });
    pasteBox.append(h("p", "co-draft-hint", "Your sentences with each answer in [brackets], then ---, then the word bank (|-separated). Exactly as you paste it."), pasteInput, pasteAdd, pasteMsg);
    row.append(
      button("+ Talk stage", "co-draft-btn co-small", () => change(addTalkStage(current, last))),
      button("+ Slide", "co-draft-btn co-small", () => change(addSlideStage(current, last))),
      button("+ Gap exercise (paste)", "co-draft-btn co-small", () => (pasteBox.hidden = !pasteBox.hidden)),
    );
    wrap.append(row, pasteBox);
    return wrap;
  }

  // --- State changes. ---

  /** A structural change: redraw everything. */
  function change(next: LessonPack) {
    pack = next;
    render();
  }

  /** A typed change: keep the fields as they are, refresh only the gate. */
  function update(next: LessonPack) {
    pack = next;
    refreshGate();
  }

  function render() {
    const scroll = window.scrollY;
    root.replaceChildren();

    if (generated) {
      root.append(h("h2", "", `Review: ${generated.draft.pack.title}`), h("p", "co-approval-summary", generated.draft.summary));
    } else if (review.origin === "pasted") {
      root.append(
        h("h2", "", "Review: pasted exercise"),
        h("p", "co-approval-summary", "Your sentences exactly as pasted, one gap activity per sentence. No model was used."),
      );
    } else {
      const titles = {
        "lesson-plan": "Your lesson plan, ready to finish",
        "lesson-file": "Your lesson file",
        saved: "Edit lesson",
      } as const;
      root.append(h("h2", "", `${titles[review.origin as keyof typeof titles]}: ${pack?.title ?? ""}`));
      if (review.origin === "lesson-plan") {
        root.appendChild(
          h(
            "p",
            "co-approval-summary",
            review.unchecked
              ? "Your PDF has no text layer (it's a scan), so the lines couldn't be checked against it. Read every stage before approving."
              : "Your own words, split into stages. Every line was looked up in your plan; anything not found is marked ⚑ not in your PDF, and any answer Claude wrote is marked ⚑ check.",
          ),
        );
      }
      if (review.origin === "saved") root.appendChild(h("p", "co-approval-summary", "Saving keeps this lesson's link, so the one you already have still works."));
    }

    if (paste && asksForAnswers) root.appendChild(renderPicker(paste));
    if (compileErrors.length) {
      const box = h("div", "co-error");
      box.appendChild(h("p", "", "This can't be loaded yet:"));
      const list = h("ul");
      for (const e of compileErrors) list.appendChild(h("li", "", e));
      box.appendChild(list);
      root.appendChild(box);
    }

    if (pack) {
      const newWords = pack.cards.filter((c) => c.audio === null);
      if (newWords.length > 0) {
        root.append(
          h(
            "p",
            audioAvailable ? "co-note" : "co-note co-warn",
            audioAvailable
              ? `When you approve, ${newWords.length} new word(s) will be recorded with ElevenLabs (normal and slow): ${newWords.map((c) => c.word).join(", ")}.`
              : `No ElevenLabs key on the service: ${newWords.map((c) => c.word).join(", ")} will be silent, marked 🔇 on the card. No robot voice is used instead.`,
          ),
        );
      }

      if (generated && generated.draft.teachNormally.length > 0) {
        const section = h("section", "co-teach-normally");
        section.append(h("h3", "", "Taught normally — no objects"));
        const list = h("ul");
        for (const t of generated.draft.teachNormally) {
          const li = h("li");
          li.append(h("strong", "", t.exercise), document.createTextNode(` — ${t.why}`));
          list.appendChild(li);
        }
        section.appendChild(list);
        root.appendChild(section);
      }

      const current = pack;
      root.append(h("h3", "", `Stages (${current.items.length})`));
      current.items.forEach((_, i) => root.appendChild(renderStage(current, i)));
      root.appendChild(renderAddRow(current));
    }

    if (generated) {
      const planSection = h("details", "co-plan");
      planSection.open = true;
      const planSummary = h("summary", "", "Teaching plan");
      const copy = h("button", "co-draft-btn co-small", "Copy plan");
      copy.addEventListener("click", async (e) => {
        e.preventDefault();
        await navigator.clipboard.writeText(generated.draft.plan);
        copy.textContent = "Copied ✓";
      });
      planSummary.appendChild(copy);
      planSection.append(planSummary, renderMarkdown(generated.draft.plan));
      root.appendChild(planSection);
    }

    const actions = h("div", "co-approval-actions");
    approve.textContent = review.origin === "saved" ? "Save changes" : "Approve — use this lesson";
    const discard = h("button", "co-draft-btn", review.origin === "saved" ? "Close without saving" : "Discard");
    discard.disabled = busy;
    approve.onclick = () => void approveDraft();
    download.onclick = () => downloadLesson();
    discard.addEventListener("click", () => {
      if (confirm(review.origin === "saved" ? "Close? Unsaved changes are lost." : "Discard this draft? Nothing is saved.")) handlers.onDiscard();
    });
    actions.append(approve, download, discard);
    root.append(flagbar, status, actions);
    refreshGate();
    window.scrollTo(0, scroll);
  }

  async function regenerate(activityId: string, regen: HTMLButtonElement) {
    if (!generated || !pack) return;
    busy = true;
    regen.textContent = "Regenerating…";
    root.querySelectorAll("button").forEach((b) => ((b as HTMLButtonElement).disabled = true));
    try {
      pack = await regenerateActivity({ brief: generated.brief, pack: tidy(pack), plan: generated.draft.plan, activityId });
      busy = false;
      render();
    } catch (err) {
      busy = false;
      render();
      status.replaceChildren(renderServiceError("Couldn't regenerate that activity", err));
    }
  }

  function downloadLesson() {
    if (!pack) return;
    const final = tidy(pack);
    if (validatePack(final).length) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(final, null, 2)], { type: "application/json" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `${final.id}.json` });
    a.click();
    URL.revokeObjectURL(url);
  }

  async function approveDraft() {
    if (!pack) return;
    busy = true;
    root.querySelectorAll("button").forEach((b) => ((b as HTMLButtonElement).disabled = true));
    try {
      let final = tidy(pack);
      const problems = validatePack(final);
      if (problems.length) throw new Error(problems.slice(0, 3).join("; "));
      let audio: Record<string, string> = {};
      let voiced = 0;
      let silent = 0;
      let reason: string | undefined;
      // New words are recorded at approval, for every door. A pack with none needs no service at all.
      const newWords = final.cards.filter((c) => c.audio === null).length;
      if (newWords > 0) {
        status.replaceChildren(audioAvailable ? `Recording ${newWords} word(s) with ElevenLabs…` : "Saving…");
        approve.textContent = "Saving…";
        const recorded = await recordCardAudio(final);
        ({ pack: final, audio, reason } = recorded);
        voiced = recorded.voiced.length;
        silent = recorded.silent.length;
      }
      status.replaceChildren("Saving the lesson…");
      // An edit of a lesson this browser has a link for keeps that link.
      const token = await lessonToken(final.id);
      await savePack(final, audio, generated?.draft.plan, token);
      await setSelectedPackId(final.id);
      handlers.onApproved({ pack: final, voiced, silent, reason });
    } catch (err) {
      busy = false;
      render();
      status.replaceChildren(renderServiceError("Couldn't save the lesson", err));
    }
  }

  recompile();
  render();
}
