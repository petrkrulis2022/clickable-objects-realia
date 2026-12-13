import { LESSON_TEMPLATE, lessonOutline, tabKey } from "@vennmeet/lesson-gen";
import type { Card } from "@vennmeet/shared";
import { el } from "./dom";
import { narrativeNodes } from "./narrative";
import type { Review } from "./state";

// The A4 teacher sheet: the plan with its minutes, what to say at each step, the keys, the homework link. In the
// language of the teacher's notes. Printed from the browser (Print), laid out to fit about two pages.

const LABELS = {
  cs: { student: "Student", date: "Datum", level: "Úroveň", length: "Délka", aim: "Cíl", plan: "Plán hodiny", homework: "Domácí úkol", keys: "Klíč ke cvičením", min: "min" },
  en: { student: "Student", date: "Date", level: "Level", length: "Length", aim: "Aim", plan: "Lesson plan", homework: "Homework", keys: "Exercise keys", min: "min" },
};

function cardNodes(card: Card): Node[] {
  const title = "title" in card && card.title ? [el("div", { cls: "s-title", textContent: card.title })] : [];
  switch (card.kind) {
    case "note":
      return card.text.trim() ? [...title, el("p", {}, ...narrativeNodes(card.text))] : [];
    case "phrase":
      return [...title, el("p", {}, el("b", { cls: "say", textContent: card.text }))];
    case "list":
      return [...title, el("ol", { cls: /^\d+\./.test(card.lines[0] ?? "") ? "plain" : "" }, ...card.lines.map((l) => el("li", {}, ...narrativeNodes(l))))];
    case "checklist":
      return [...title, el("ul", {}, ...card.items.map((i) => el("li", {}, ...narrativeNodes(i.text))))];
    case "number":
      return [...title, el("p", { textContent: `${card.value}${card.spoken ? ` (${card.spoken})` : ""}` })];
    case "goal":
      return [...title, el("p", { textContent: card.want })];
    default:
      return [];
  }
}

/** The sheet for a review. `date` is shown as given. */
export function teacherSheet(review: Review, date: string): HTMLElement {
  const L = LABELS[review.notesLanguage];
  const sheet = el("article", { cls: "sheet" });
  sheet.lang = review.notesLanguage;
  const outline = review.deck ? lessonOutline(review.deck) : null;
  const meta = [
    review.studentName ? `${L.student}: ${review.studentName}` : "",
    date ? `${L.date}: ${date}` : "",
    review.set?.level ? `${L.level}: ${review.set.level}` : "",
    outline?.totalMinutes ? `${L.length}: ${outline.totalMinutes} ${L.min}` : "",
  ].filter(Boolean);
  sheet.append(el("h1", { textContent: review.title }), el("p", { cls: "s-meta", textContent: meta.join(" · ") }));
  if (outline?.aim) sheet.append(el("p", { cls: "s-aim" }, el("b", { textContent: `${L.aim}: ` }), outline.aim));

  if (review.deck && outline) {
    const table = el("table", { cls: "s-plan" });
    table.append(el("caption", { textContent: L.plan }));
    outline.steps.forEach((s, i) => table.append(el("tr", {}, el("td", { textContent: `${i + 1}.` }), el("td", { textContent: s.title }), el("td", { textContent: s.minutes ? `${s.minutes} ${L.min}` : "" }))));
    sheet.append(table);
    // A studio lesson's first section is the plan itself (already in the table).
    const sections = review.deck.template === LESSON_TEMPLATE ? review.deck.sections.slice(1) : review.deck.sections;
    for (const [i, s] of sections.entries()) {
      sheet.append(el("section", { cls: "s-step" }, el("h2", { textContent: `${i + 1}. ${s.title}` }), ...s.cards.flatMap(cardNodes)));
    }
  } else if (review.set) {
    // Only a set: its keys.
    sheet.append(el("h2", { textContent: L.keys }));
    review.set.tabs.forEach((tab, i) => {
      sheet.append(el("section", { cls: "s-step" }, el("div", { cls: "s-title", textContent: `${i + 1}. ${tab.title}` }), el("ol", { cls: "plain" }, ...tabKey(tab).map((l) => el("li", {}, ...narrativeNodes(l))))));
    });
  }
  if (review.link) sheet.append(el("p", { cls: "s-link" }, el("b", { textContent: `${L.homework}: ` }), review.link));
  return sheet;
}

/** Prints one sheet: it is copied into the page's print area, which is all the printer sees (style.css). */
export function printSheet(sheet: HTMLElement): void {
  const root = document.getElementById("print-root")!;
  root.replaceChildren(sheet.cloneNode(true));
  const clear = () => {
    root.replaceChildren();
    window.removeEventListener("afterprint", clear);
  };
  window.addEventListener("afterprint", clear);
  window.print();
}
