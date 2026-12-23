import { lessonOutline, withHomeworkLink } from "@vennmeet/lesson-gen";
import { canvasPng, drawBackground, longDate } from "../background";
import { C, type Bi } from "../copy";
import { button, copyText, download, el, field, input, relabel, slug } from "../dom";
import { sizeText } from "../files";
import { bindText, T, tr } from "../i18n";
import { go } from "../nav";
import { deckView, emptyNote, setList, studentPreview } from "../preview";
import { RelayError } from "../relay";
import { printSheet, teacherSheet } from "../sheet";
import { buildExplainDeck } from "@vennmeet/lesson-gen";
import { currentClient } from "../aiSupport";
import { canvasSlide, cleanTitle, dataUrl, draft, explainDrafts, imageSlide, MAX_SLIDES, MAX_SLIDES_TOTAL_BYTES, pdfSlides, slideFileKind, totalBytes, type SlideDraft } from "../slides";
import { state, type Review } from "../state";

// Review: everything the build made, before anything is used. The homework (as a list and in the real player), the
// teacher's notes, the A4 sheet and the Meet background. Publishing the homework and sending the lesson to the
// extension are separate, explicit buttons; the files are under Advanced.

type Tab = "homework" | "notes" | "sheet" | "background" | "slides";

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
          review.slidesLoaded = true; // a new set: no saved slides to read
          if (review.planSlide !== false || review.slides?.length) {
            try {
              await saveSlides(review);
            } catch (err) {
              rerender();
              said.append(relayProblem(err));
              return;
            }
          }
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

// ---------- slides ----------

/** The steps the lesson plan picture shows: the notes' plan, or the homework's tabs. */
function planSteps(review: Review): string[] {
  return review.deck ? lessonOutline(review.deck).steps.map((s) => s.title) : (review.set?.tabs.map((t) => t.title) ?? []);
}

/** The lesson plan picture as on the Meet background, without the student's name, date or time (it is public). */
async function planCanvas(review: Review): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  await drawBackground(canvas, { title: review.title, student: "", date: "", time: "", steps: planSteps(review) });
  return canvas;
}

/** Saves the slides to the published set: the plan picture first (if ticked), then the teacher's own. */
async function saveSlides(review: Review): Promise<number> {
  const list: SlideDraft[] = [];
  if (review.planSlide !== false) list.push(await canvasSlide(await planCanvas(review), "Lesson plan"));
  list.push(...(review.slides ?? []));
  if (list.length > MAX_SLIDES) throw new Error("too many");
  if (totalBytes(list) > MAX_SLIDES_TOTAL_BYTES) throw new Error("too big");
  const body = await Promise.all(list.map(async (s) => ({ title: cleanTitle(s.title), image: await dataUrl(s.blob) })));
  await state.relay!.putSlides(review.setId!, body);
  review.slidesDirty = false;
  return list.length;
}

/** A published set's saved slides, read once into the list so the teacher can change them. */
async function loadSavedSlides(review: Review): Promise<void> {
  const saved = await state.relay!.getSlides(review.setId!);
  const drafts = await Promise.all(saved.map(async (s) => draft(s.title, await state.relay!.slideBlob(s.src))));
  review.slides = drafts;
  // What was saved is the whole list (a plan picture in it is one of the slides now).
  review.planSlide = saved.length ? false : (review.planSlide ?? true);
  review.slidesLoaded = true;
}

function slidesTab(review: Review): HTMLElement {
  review.slides ??= [];
  review.planSlide ??= true;
  const said = el("p", { cls: "status", id: "slides-said" });
  const trouble = el("div");
  const list = el("ol", { cls: "slides", id: "slides-list" });
  const count = el("p", { cls: "note", id: "slides-count" });
  const holder = el("div", { id: "slides-tab" });
  const say = (text: ReturnType<typeof C.slidesSaved> | null, kind: "" | "ok" | "bad" = "") => {
    said.className = `status${kind ? ` ${kind}` : ""}`;
    said.replaceChildren(...(text ? [T(text)] : []));
  };
  const changed = () => {
    review.slidesDirty = true;
    renderList();
    renderSave();
  };

  const plan = el("input", { type: "checkbox", id: "slides-plan", checked: review.planSlide });
  plan.addEventListener("change", () => {
    review.planSlide = plan.checked;
    changed();
  });
  const planThumb = el("canvas", { cls: "thumb" });
  void planCanvas(review).then((c) => {
    planThumb.width = c.width;
    planThumb.height = c.height;
    planThumb.getContext("2d")!.drawImage(c, 0, 0);
  });

  function renderList(): void {
    const slides = review.slides!;
    const rows: HTMLElement[] = [];
    if (review.planSlide) rows.push(el("li", { cls: "planrow" }, el("span", { cls: "num", textContent: "1" }), planThumb, el("span", { cls: "fixed" }, T(C.slidesPlanRow))));
    const first = review.planSlide ? 2 : 1;
    slides.forEach((s, i) => {
      const img = el("img", { src: s.url, alt: "", cls: "thumb" });
      const title = input({ value: s.title, maxLength: 80 });
      bindText(title, "placeholder", C.slideTitle);
      bindText(title, "aria-label", C.slideTitle);
      title.addEventListener("input", () => {
        s.title = title.value;
        review.slidesDirty = true;
        renderSave();
      });
      const move = (d: number) => {
        const j = i + d;
        if (j < 0 || j >= slides.length) return;
        [slides[i], slides[j]] = [slides[j], slides[i]];
        changed();
      };
      const icon = (text: string, label: typeof C.slideUp, onClick: () => void, disabled = false) => {
        const b = el("button", { type: "button", cls: "small quiet", textContent: text, disabled });
        bindText(b, "aria-label", label);
        bindText(b, "title", label);
        b.addEventListener("click", onClick);
        return b;
      };
      rows.push(el("li", {},
        el("span", { cls: "num", textContent: String(first + i) }),
        img,
        title,
        icon("↑", C.slideUp, () => move(-1), i === 0),
        icon("↓", C.slideDown, () => move(1), i === slides.length - 1),
        icon("✕", C.slideRemove, () => {
          URL.revokeObjectURL(s.url);
          slides.splice(i, 1);
          changed();
        }),
      ));
    });
    list.replaceChildren(...(rows.length ? rows : [el("li", { cls: "empty" }, T(C.slidesNone))]));
    const n = slides.length + (review.planSlide ? 1 : 0);
    count.replaceChildren(T(C.slidesCount(n, sizeText(totalBytes(slides)))));
  }

  const files = el("input", { type: "file", accept: ".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp", multiple: true, id: "slide-files", cls: "visually-hidden" });
  const pick = el("label", { cls: "btn", htmlFor: "slide-files" }, T(C.slidesAdd));
  files.addEventListener("change", async () => {
    const chosen = Array.from(files.files ?? []);
    files.value = "";
    const problems: ReturnType<typeof C.slidesSaved>[] = [];
    for (const file of chosen) {
      const room = MAX_SLIDES - review.slides!.length - (review.planSlide ? 1 : 0);
      if (room <= 0) {
        problems.push(C.slidesTooMany(MAX_SLIDES));
        break;
      }
      const kind = slideFileKind(file);
      if (!kind) {
        problems.push(C.slidesBadFile(file.name));
        continue;
      }
      try {
        if (kind === "image") review.slides!.push(await imageSlide(file));
        else {
          const { slides, skipped } = await pdfSlides(file, room, (n, total) => say(C.slidesReading(file.name, n, total)));
          review.slides!.push(...slides);
          if (skipped) problems.push(C.slidesTooMany(MAX_SLIDES));
        }
        changed();
      } catch (err) {
        // The reason, for support (the file's content never goes to the console).
        console.warn("[slides] couldn't read a file:", err instanceof Error ? `${err.name}: ${err.message}` : String(err));
        problems.push(C.slidesUnreadable(file.name));
      }
    }
    if (problems.length) {
      said.className = "status bad";
      said.replaceChildren(...problems.flatMap((p, i) => (i ? [" ", T(p)] : [T(p)])));
    } else say(null);
  });

  const aiBtn = button(C.slidesAi, async (b) => {
    const llm = currentClient();
    if (!llm) return say(C.slidesNoAi, "bad");
    b.disabled = true;
    relabel(b, C.slidesAiMaking);
    say(null);
    try {
      const set = review.set!;
      const deck = await buildExplainDeck(llm, { level: set.level ?? "B1", topic: set.topic, studentLanguage: set.studentLanguage ?? "Czech" }, set);
      const room = MAX_SLIDES - review.slides!.length - (review.planSlide ? 1 : 0);
      const drafts = (await explainDrafts(deck)).slice(0, Math.max(0, room));
      review.slides!.push(...drafts);
      changed();
      say(C.slidesAiAdded(drafts.length), "ok");
    } catch (err) {
      say(C.slidesFailed(err instanceof Error ? err.message : String(err)), "bad");
    }
    b.disabled = false;
    relabel(b, C.slidesAi);
  }, "small");
  aiBtn.id = "slides-ai";
  const saveRow = el("div", { cls: "row" });
  function renderSave(): void {
    if (!review.setId) {
      saveRow.replaceChildren(el("p", { cls: "note" }, T(C.slidesWithPublish)));
      return;
    }
    const save = button(C.slidesSave, async (b) => {
      b.disabled = true;
      relabel(b, C.slidesSaving);
      say(null);
      trouble.replaceChildren();
      try {
        const n = await saveSlides(review);
        say(n ? C.slidesSaved(n) : C.slidesRemoved, "ok");
      } catch (err) {
        if (err instanceof Error && err.message === "too big") say(C.slidesTooBig, "bad");
        else if (err instanceof Error && err.message === "too many") say(C.slidesTooMany(MAX_SLIDES), "bad");
        else trouble.replaceChildren(relayProblem(err));
      }
      b.disabled = false;
      relabel(b, C.slidesSave);
      renderSave();
    }, "primary");
    save.id = "slides-save";
    saveRow.replaceChildren(...[save, review.slidesDirty ? el("span", { cls: "note" }, T(C.slidesUnsaved)) : null].filter((n): n is HTMLElement => !!n));
  }

  const build = () => {
    renderList();
    renderSave();
    holder.replaceChildren(
      el("p", { cls: "note" }, T(C.slidesHelp)),
      el("p", { cls: "assure" }, T(C.slidesOwn)),
      el("label", { cls: "choice" }, plan, el("span", {}, T(C.slidesPlan))),
      el("div", { cls: "row" }, files, pick, aiBtn),
      said,
      list,
      count,
      saveRow,
      trouble,
    );
  };
  if (review.setId && !review.slidesLoaded) {
    holder.append(el("p", { cls: "note" }, T(C.slidesLoading)));
    void loadSavedSlides(review)
      .then(() => {
        plan.checked = review.planSlide!;
        build();
      })
      .catch((err) => holder.replaceChildren(relayProblem(err)));
  } else build();
  return holder;
}

/** What the second check did to a set built just now: its fixes with their reasons, and anything left to look at. */
function checkReport(review: Review): HTMLElement | null {
  const c = review.check;
  if (!c) return review.slidesError ? el("p", { cls: "assure", id: "check-report" }, T(C.slidesFailed(review.slidesError))) : null;
  const slidesNote = review.slidesError ? el("p", { cls: "assure" }, T(C.slidesFailed(review.slidesError))) : null;
  if (c.error) return el("div", { id: "check-report" }, el("p", { cls: "assure" }, T(C.checkFailed(c.error))), slidesNote);
  const left = c.remaining.length ? el("div", {}, el("p", { cls: "note" }, T(C.checkLeft)), el("ul", {}, ...c.remaining.map((r) => el("li", { textContent: r })))) : null;
  if (!c.applied.length) return el("div", { id: "check-report" }, el("p", { cls: "status ok" }, T(C.checkClean)), left, slidesNote);
  return el("details", { cls: "check", id: "check-report" },
    el("summary", {}, T(C.checkFixed(c.applied.length))),
    el("ul", {}, ...c.applied.map((f) => el("li", {}, el("b", {}, T(C.checkWhere(f.tab + 1, f.item === undefined ? undefined : f.item + 1))), " ", f.why))),
    left,
    slidesNote,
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
    body.replaceChildren(t === "homework" ? homeworkTab(review) : t === "notes" ? (review.deck ? deckView(review.deck) : emptyNote(C.noDeck)) : t === "sheet" ? sheetTab(review) : t === "slides" ? slidesTab(review) : backgroundTab(review));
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
  if (review.set) tabs.append(tabButton("slides", C.tabSlides));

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
    checkReport(review),
    actionsHolder,
    el("section", { cls: "card" }, tabs, body),
    ].filter((n): n is HTMLElement => !!n),
  );
  return page;
}
