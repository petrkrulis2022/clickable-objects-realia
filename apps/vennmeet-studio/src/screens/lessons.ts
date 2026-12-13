import { DECK_LABELS } from "@vennmeet/lesson-gen";
import { checkDeck, DECK_LIMITS, DeckImportError } from "@vennmeet/shared";
import { C } from "../copy";
import { bi, button, el } from "../dom";
import { dayBi, T, tr } from "../i18n";
import { go } from "../nav";
import { homeworkLink, RelayError, type LessonInfo, type SetInfo } from "../relay";
import { state, type Review } from "../state";
import { titleFromDeckName } from "./newLesson";

// My lessons: what was sent to VennMeet and the published homework links, the key's own, newest first. Each can be
// opened again into Review, or deleted.

function problem(err: unknown): HTMLElement {
  const detail = err instanceof RelayError && err.status ? err.message : err instanceof DeckImportError ? err.message : "";
  return el("div", { cls: "problem" }, el("p", {}, T(err instanceof RelayError && err.status === 0 ? C.offline : C.loadFailed)), detail ? el("p", { cls: "detail", textContent: detail }) : null);
}

function row(title: string, created: string, extra: Node | null, open: () => Promise<void>, remove: () => Promise<void>, confirmText: typeof C.confirmDeleteSet): HTMLElement {
  const said = el("div");
  const li = el("li", { cls: "item" });
  const openBtn = button(C.reopen, async (b) => {
    b.disabled = true;
    said.replaceChildren();
    try {
      await open();
    } catch (err) {
      b.disabled = false;
      said.append(problem(err));
    }
  }, "small");
  const del = button(C.delete, async (b) => {
    if (!confirm(tr(confirmText))) return;
    b.disabled = true;
    try {
      await remove();
      li.remove();
    } catch (err) {
      b.disabled = false;
      said.append(problem(err));
    }
  }, "small quiet");
  li.append(el("div", { cls: "meta" }, el("b", { textContent: title }), el("span", { cls: "note" }, T(dayBi(created))), extra), el("div", { cls: "row tight" }, openBtn, del), said);
  return li;
}

async function openLesson(info: LessonInfo): Promise<void> {
  const relay = state.relay!;
  const stored = await relay.getLesson(info.id);
  const deck = checkDeck(stored.deck, { limits: DECK_LIMITS });
  const review: Review = { source: "stored", title: titleFromDeckName(info.title), studentName: "", notesLanguage: deck.sections[0]?.title === DECK_LABELS.cs.plan ? "cs" : "en", deck, lessonId: info.id };
  if (info.exerciseSetId) {
    review.setId = info.exerciseSetId;
    review.link = homeworkLink(info.exerciseSetId);
    try {
      review.set = await relay.getSet(info.exerciseSetId);
    } catch {
      // the homework was deleted since: the notes still open
    }
  }
  state.review = review;
  void go("review");
}

async function openSet(info: SetInfo): Promise<void> {
  const set = await state.relay!.getSet(info.id);
  state.review = { source: "homework", title: set.title, studentName: "", notesLanguage: state.brief.notesLanguage, set, setId: info.id, link: info.link };
  void go("review");
}

export function lessonsScreen(): HTMLElement {
  const lessons = el("ul", { cls: "list", id: "lesson-list" }, bi("li", C.loading, "note"));
  const sets = el("ul", { cls: "list", id: "set-list" }, bi("li", C.loading, "note"));
  const relay = state.relay!;
  void relay.listLessons().then(
    (list) =>
      lessons.replaceChildren(
        ...(list.length
          ? list.map((l) => row(l.title, l.created, l.exerciseSetId ? el("span", { cls: "note" }, " · ", T(C.withHomework)) : null, () => openLesson(l), () => relay.deleteLesson(l.id).then(() => undefined), C.confirmDeleteLesson))
          : [bi("li", C.nothingYet, "note")]),
      ),
    (err) => lessons.replaceChildren(el("li", {}, problem(err))),
  );
  void relay.listSets().then(
    (list) =>
      sets.replaceChildren(
        ...(list.length
          ? list.map((s) => row(s.title, s.created, el("a", { href: s.link, target: "_blank", rel: "noopener", cls: "note", textContent: ` ${s.link.replace("https://", "")}` }), () => openSet(s), () => relay.deleteSet(s.id).then(() => undefined), C.confirmDeleteSet))
          : [bi("li", C.nothingYet, "note")]),
      ),
    (err) => sets.replaceChildren(el("li", {}, problem(err))),
  );
  return el("div", { cls: "stack" },
    bi("h1", C.navLessons),
    el("section", { cls: "card" }, bi("h2", C.sentLessons), lessons),
    el("section", { cls: "card" }, bi("h2", C.homeworkLinks), sets),
  );
}
