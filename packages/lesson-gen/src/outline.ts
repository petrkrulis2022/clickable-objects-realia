import type { Deck } from "@vennmeet/shared";
import { LESSON_TEMPLATE } from "./lessonDeck.js";

// A lesson's outline, read back from its deck: the steps and their minutes, for the A4 sheet and the Meet
// background. A deck made by the studio has its steps in the plan's checklist ("Warm-up · 5 min"); any other deck
// (one imported by hand) gives its section titles, with minutes where a title says them.

export interface OutlineStep {
  title: string;
  minutes?: number;
}

export interface LessonOutline {
  title: string;
  aim?: string;
  steps: OutlineStep[];
  totalMinutes?: number;
}

const MINUTES_RE = /^(.*?)\s*(?:·|-|–|—|\()\s*(\d{1,3})\s*min\.?\)?\s*$/i;

/** "Warm-up · 5 min" -> { title: "Warm-up", minutes: 5 }; a line without minutes is all title. */
export function parseStepLine(line: string): OutlineStep {
  const m = MINUTES_RE.exec(line.trim());
  return m && m[1].trim() ? { title: m[1].trim(), minutes: Number(m[2]) } : { title: line.trim() };
}

export function lessonOutline(deck: Deck): LessonOutline {
  const first = deck.sections[0];
  const checklist = first?.cards.find((c) => c.kind === "checklist");
  const goal = first?.cards.find((c) => c.kind === "goal");
  let steps: OutlineStep[];
  if (deck.template === LESSON_TEMPLATE && checklist?.kind === "checklist") {
    steps = checklist.items.map((i) => parseStepLine(i.text));
  } else {
    steps = deck.sections.map((s) => parseStepLine(s.title));
  }
  const timed = steps.filter((s) => s.minutes !== undefined);
  return {
    title: deck.name,
    ...(goal?.kind === "goal" && goal.want.trim() ? { aim: goal.want } : {}),
    steps,
    ...(timed.length ? { totalMinutes: timed.reduce((sum, s) => sum + (s.minutes ?? 0), 0) } : {}),
  };
}
