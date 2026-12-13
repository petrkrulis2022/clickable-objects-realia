import { lessonOutline, withHomeworkLink } from "@vennmeet/lesson-gen";
import { canvasPng, drawBackground, longDate } from "../background";
import { C, type Bi } from "../copy";
import { button, copyText, download, el, field, input, relabel, slug } from "../dom";
import { T } from "../i18n";
import { go } from "../nav";
import { deckView, emptyNote, setList, studentPreview } from "../preview";
import { RelayError } from "../relay";
import { printSheet, teacherSheet } from "../sheet";
import { state, type Review } from "../state";

// Review: everything the build made, before anything is used. The homework (as a list and in the real player), the
// teacher's notes, the A4 sheet and the Meet background. Publishing the homework and sending the lesson to the
// extension are separate, explicit buttons; the files are under Advanced.

type Tab = "homework" | "notes" | "sheet" | "background";

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const nextHour = () => `${String((new Date().getHours() + 1) % 24).padStart(2, "0")}:00`;

/** What to say when the relay refused: its problems, or why. */
function relayProblem(err: unknown): HTMLElement {
  if (err instanceof RelayError) {
    if (err.status === 0) return el("div", { cls: "problem" }, el("p", {}, T(C.offline)));
    if (err.status === 401 || err.status === 403) return el("div", { cls: "problem" }, el("p", {}, T(C.keyRefused)), el("p", { cls: "detail", textContent: err.message }));
    return el("div", { cls: "problem" }, el("p", {}, T(C.serverSaid)), el("p", { cls: "detail", textContent: err.message }), err.problems.length ? el("ul", { cls: "problems" }, ...err.problems.map((p) => el("li", { textContent: p }))) : null);
  }
  return el("div", { cls: "problem" }, el("p", {}, T(C.somethingWrong)));
}

/** Where "Open" goes: the link itself, or on a local copy of the site, the local player with the local relay. */
function openHref(review: Review): string {
  const local = location.hostname === "localhost" || location.hostname === "127.0.0.1";
  return local && review.setId ? `${location.origin}/x/${review.setId}?relay=${encodeURIComponent(state.relayBase)}` : review.link!;
}

function linkRow(review: Review): HTMLElement {
  const box = el("input", { readOnly: true, value: review.link!, id: "homework-link", cls: "linkbox" });
  box.addEventListener("focus", () => box.select());
  const copy = button(C.copy, async (b) => {
    if (await copyText(review.link!)) relabel(b, C.copied);
    else box.select();
  }, "small");
  const open = el("a", { cls: "btn small quiet", href: openHref(review), target: "_blank", rel: "noopener" }, T(C.open));
  return el("div", { cls: "published" }, el("p", {}, T(C.published)), el("div", { cls: "row tight" }, box, copy, open), el("p", { cls: "note" }, T(C.publishHelp)));
}

function actions(review: Review, rerender: () => void): HTMLElement {
  const said = el("div", { id: "review-said" });
  const kids: (Node | null)[] = [];

  if (review.set) {
    if (review.link) kids.push(linkRow(review));
    else {
      const publish = button(C.publish, async (b) => {
        b.disabled = true;
        relabel(b, C.publishing);
        said.replaceChildren();
        try {
          const { id, link } = await state.relay!.publishSet(review.set!);
          review.setId = id;
          review.link = link;
          rerender();
        } catch (err) {
          b.disabled = false;
          relabel(b, C.publish);
          said.append(relayProblem(err));
        }
      }, "primary");
      publish.id = "publish";
      kids.push(el("div", { cls: "action" }, publish));
    }
  }

  if (review.deck) {
    if (review.lessonId) kids.push(el("p", { cls: "status ok", id: "sent" }, T(C.sent)));
    else {
      const send = button(C.sendToVm, async (b) => {
        b.disabled = true;
        relabel(b, C.sending);
        said.replaceChildren();
        try {
          const deck = review.link ? withHomeworkLink(review.deck!, review.link, review.notesLanguage) : review.deck!;
          const { id } = await state.relay!.sendLesson({ title: deck.name, deck, ...(review.setId ? { exerciseSetId: review.setId } : {}) });
          review.deck = deck;
          review.lessonId = id;
          rerender();
        } catch (err) {
          b.disabled = false;
          relabel(b, C.sendToVm);
          said.append(relayProblem(err));
        }
      }, "primary");
      send.id = "send";
      kids.push(el("div", { cls: "action" }, send, el("p", { cls: "note" }, T(C.sendHelp), review.set && review.link ? el("span", {}, " ", T(C.sendWithLink)) : null)));
    }
  }

  const name = slug(review.title);
  const advanced = el("details", { cls: "advanced" },
    el("summary", {}, T(C.advanced)),
    el("div", { cls: "row" },
      review.deck ? button(C.downloadDeck, () => download(`${name}-notes.json`, new Blob([JSON.stringify(review.deck, null, 2)], { type: "application/json" })), "small quiet") : null,
      review.set ? button(C.downloadSet, () => download(`${name}-exercises.json`, new Blob([JSON.stringify(review.set, null, 2)], { type: "application/json" })), "small quiet") : null,
    ),
  );
  return el("section", { cls: "card actions" }, ...kids, said, advanced);
}

function homeworkTab(review: Review): HTMLElement {
  if (!review.set) return emptyNote(C.noSet);
  const player = el("details", { cls: "try" }, el("summary", {}, T(C.tryAsStudent)));
  player.addEventListener("toggle", () => {
    if (player.open && !player.querySelector("iframe")) player.append(studentPreview(review.set!));
  });
  return el("div", {}, player, setList(review.set));
}

function sheetTab(review: Review): HTMLElement {
  const date = input({ type: "date", value: today(), id: "sheet-date" });
  const holder = el("div", { cls: "paper" });
  const draw = () => holder.replaceChildren(teacherSheet(review, date.value ? longDateIn(date.value, review.notesLanguage) : ""));
  date.addEventListener("change", draw);
  draw();
  const print = button(C.print, () => printSheet(holder.firstElementChild as HTMLElement), "primary small");
  print.id = "print";
  return el("div", {}, el("p", { cls: "note" }, T(C.sheetHelp)), el("div", { cls: "row" }, field(C.bgDate, date), print), holder);
}

function longDateIn(iso: string, l: "cs" | "en"): string {
  const d = new Date(`${iso}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : new Intl.DateTimeFormat(l === "cs" ? "cs-CZ" : "en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(d);
}

function backgroundTab(review: Review): HTMLElement {
  const title = input({ value: review.title, id: "bg-title" });
  const student = input({ value: review.studentName, id: "bg-student" });
  const date = input({ type: "date", value: today(), id: "bg-date" });
  const time = input({ type: "time", value: nextHour(), id: "bg-time" });
  const canvas = el("canvas", { cls: "bg-preview", id: "bg-canvas" });
  const steps = el("textarea", { id: "bg-steps", rows: 6 });
  steps.value = (review.deck ? lessonOutline(review.deck).steps.map((s) => s.title) : (review.set?.tabs.map((t) => t.title) ?? [])).join("\n");
  let pending = 0;
  const redraw = () => {
    const mine = ++pending;
    canvas.dataset.drawn = "";
    void drawBackground(canvas, { title: title.value, student: student.value, date: longDate(date.value), time: time.value, steps: steps.value.split("\n") }).then(() => {
      if (mine === pending) canvas.dataset.drawn = "1";
    });
  };
  for (const i of [title, student, date, time, steps]) i.addEventListener("input", redraw);
  redraw();
  const save = button(C.bgDownload, async () => download(`meet-background-${slug(title.value || review.title)}.png`, await canvasPng(canvas)), "primary small");
  save.id = "bg-download";
  return el("div", {},
    el("p", { cls: "note" }, T(C.bgHelp)),
    el("div", { cls: "grid4" }, field(C.bgTitle, title), field(C.bgStudent, student), field(C.bgDate, date), field(C.bgTime, time)),
    field(C.bgSteps, steps),
    canvas,
    el("div", { cls: "row" }, save),
  );
}

export function reviewScreen(): HTMLElement {
  const review = state.review;
  if (!review) {
    queueMicrotask(() => void go("new"));
    return el("div");
  }
  const page = el("div", { cls: "stack" });
  let tab: Tab = review.set ? "homework" : "notes";
  const body = el("div", { cls: "tabbody", id: "review-body" });
  const tabs = el("div", { cls: "subtabs" });
  tabs.setAttribute("role", "tablist");
  const showTab = (t: Tab) => {
    tab = t;
    tabs.querySelectorAll("button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === t)));
    body.replaceChildren(t === "homework" ? homeworkTab(review) : t === "notes" ? (review.deck ? deckView(review.deck) : emptyNote(C.noDeck)) : t === "sheet" ? sheetTab(review) : backgroundTab(review));
  };
  const tabButton = (t: Tab, text: Bi) => {
    const b = el("button", { type: "button" }, T(text));
    b.dataset.tab = t;
    b.id = `tab-${t}`;
    b.setAttribute("role", "tab");
    b.addEventListener("click", () => showTab(t));
    return b;
  };
  tabs.append(tabButton("homework", C.tabHomework), tabButton("notes", C.tabNotes), tabButton("sheet", C.tabSheet), tabButton("background", C.tabBackground));

  const actionsHolder = el("div");
  const renderActions = () => actionsHolder.replaceChildren(actions(review, () => {
    renderActions();
    if (tab === "sheet" || tab === "notes") showTab(tab); // the link is now on the sheet and in the notes
  }));
  renderActions();
  showTab(tab);

  page.append(
    ...[
    el("h1", { textContent: review.title }),
    el("p", { cls: "lead" }, T(C.reviewLead)),
    review.source === "built" ? el("p", {}, button(C.backToLesson, () => void go("new"), "quiet small")) : null,
    actionsHolder,
    el("section", { cls: "card" }, tabs, body),
    ].filter((n): n is HTMLElement => !!n),
  );
  return page;
}
