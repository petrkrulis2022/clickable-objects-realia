import { test } from "node:test";
import assert from "node:assert/strict";
import { checkDeck, DECK_LIMITS, type Deck } from "@vennmeet/shared";
import { chatRequest } from "./chat.js";
import { GenerationError } from "./generate.js";
import { buildLessonDeck, LESSON_TEMPLATE, quotesBalance, tabKey, validateLessonPlan, withHomeworkLink } from "./lessonDeck.js";
import { lessonOutline, parseStepLine } from "./outline.js";
import { chatSystemPrompt } from "./prompts.js";
import { BRIEF, fakeLlm, PLAN, SET } from "./testing.js";

const json = (v: unknown) => JSON.stringify(v);
const texts = (deck: Deck) => deck.sections.flatMap((s) => s.cards.flatMap((c) => ("text" in c ? [c.text] : "lines" in c ? c.lines : "items" in c ? c.items.map((i) => i.text) : [])));

test("the deck: plan with timings, a section per step with what to say and the tab's key, own sentences last", async () => {
  const { llm, requests } = fakeLlm([json(PLAN)]);
  const deck = await buildLessonDeck(llm, BRIEF, SET);
  assert.equal(requests.length, 1);
  assert.match(requests[0].system!, /THE EXERCISE SET FOR THIS LESSON/);
  assert.match(requests[0].system!, /in "double quotes", in English/);
  assert.match(requests[0].system!, /add up to 60 \(give or take 6\)/);

  assert.equal(deck.name, "Jana · Simple or continuous?");
  assert.equal(deck.template, LESSON_TEMPLATE);
  assert.equal(deck.visibility, "private");
  // It passes the shared validator, as the extension and the relay will check it.
  assert.doesNotThrow(() => checkDeck(deck, { limits: DECK_LIMITS }));

  const [plan, ...rest] = deck.sections;
  assert.equal(plan.title, "Plán");
  assert.deepEqual(plan.cards[0], { id: plan.cards[0].id, kind: "goal", title: "Cíl hodiny", want: PLAN.aim });
  const steps = plan.cards[1];
  assert.ok(steps.kind === "checklist");
  assert.equal(steps.title, "Kroky · 60 min");
  assert.deepEqual(steps.items.map((i) => i.text), ["Rozehřátí · 5 min", "Pravidlo · 7 min", "Zaškrtni · 8 min", "Zaškrtni a přetáhni · 8 min", "Přetáhni · 8 min", "Řekni · 8 min", "Přelož · 8 min", "Vlastní věty · 8 min"]);

  const tick = rest[2];
  assert.equal(tick.title, "Zaškrtni");
  assert.deepEqual(tick.cards.map((c) => c.kind), ["note", "list", "note"]);
  assert.ok(tick.cards[0].kind === "note" && tick.cards[0].title === "Co říct · 8 min" && tick.cards[0].text.includes('"Read each sentence'));
  assert.ok(tick.cards[1].kind === "list" && tick.cards[1].title === `Klíč · 1. ${SET.tabs[0].title}`);
  assert.equal((tick.cards[1] as { lines: string[] }).lines[0], "1. …last night I ___ → Continuous: was watching");
  assert.ok(tick.cards[2].kind === "note" && tick.cards[2].title === "Pozor na");

  const own = rest[rest.length - 1];
  assert.equal(own.title, "Vlastní věty");
  assert.deepEqual((own.cards[1] as { lines: string[] }).lines[0], '"What were you doing at nine last night?" → I was watching a match.');
  // Every key line has its answer after →, and every key comes from the set.
  const translateKey = (rest[6].cards[1] as { lines: string[] }).lines;
  assert.equal(translateKey.length, SET.tabs[4].items.length);
  assert.equal(translateKey[0], `1. → ${SET.tabs[4].items[0].answer}`);
  assert.ok(texts(deck).every(quotesBalance));
});

test("English notes get English labels", async () => {
  const { llm } = fakeLlm([json(PLAN)]);
  const deck = await buildLessonDeck(llm, { ...BRIEF, notesLanguage: "en", studentName: "" }, SET);
  assert.equal(deck.name, "Simple or continuous?");
  assert.deepEqual(deck.sections.map((s) => s.title).filter((t) => /Plan|Your own/.test(t)), ["Plan", "Your own sentences"]);
});

test("the plan is checked strictly: quotes, arrows, tabs, minutes", () => {
  const problems = (over: object) => {
    const r = validateLessonPlan({ ...structuredClone(PLAN), ...over }, SET, BRIEF);
    return r.ok ? [] : r.problems;
  };
  assert.deepEqual(problems({}), []);
  const steps = structuredClone(PLAN.steps);
  steps[0].say = 'Řekněte: "Hello.';
  steps[1].say = "Vysvětlete pravidlo.";
  steps[2].say = 'Ukažte: "I was watching" → was watching';
  steps[3].tab = 1;
  steps[4].tab = 9;
  assert.deepEqual(problems({ steps }), [
    'plan.steps[0].say: its "double quotes" must come in pairs',
    'plan.steps[1].say: must put what the teacher says aloud in "double quotes"',
    "plan.steps[2].say: must not contain →: VennMeet adds the answer keys itself",
    "plan.steps[3].tab: tab 1 is already used by step 3; use each tab at most once",
    "plan.steps[4].tab: must be a whole number from 0 to 5",
  ]);
  assert.deepEqual(problems({ ownSentences: { ...PLAN.ownSentences, minutes: 30 } }), ["plan: the minutes add up to 82, but the lesson is 60 minutes (give or take 6); change the steps' minutes"]);
  assert.deepEqual(problems({ extra: 1, title: "<b>x</b>" }), ['plan: unknown field "extra"', "plan.title: must be plain text: no < or >"]);
  assert.deepEqual(problems({ steps: PLAN.steps.slice(0, 2) }), ["plan.steps: must be a list of 3 to 10 steps", 'plan.steps: no step works through an exercise tab; set "tab" on the steps that do']);
});

test("a deck that isn't right twice ends in an error with the problems and the raw answer", async () => {
  const bad = { ...PLAN, steps: PLAN.steps.map((s) => ({ ...s, minutes: 20 })) };
  const { llm, requests } = fakeLlm([json(bad), json(bad)]);
  await assert.rejects(buildLessonDeck(llm, BRIEF, SET), (err: unknown) => err instanceof GenerationError && err.kind === "invalid" && err.raw === json(bad) && /minutes add up to 148/.test(err.problems[0]));
  assert.equal(requests.length, 2);
  assert.match(requests[1].messages[2].text, /minutes add up to 148/);
});

test("keys: the choice and the answer for a tick tab; the English for a translate tab", () => {
  assert.deepEqual(tabKey(SET.tabs[0]).slice(0, 2), ["1. …last night I ___ → Continuous: was watching", "2. Don't worry, I ___ → Simple: will call"]);
  assert.equal(tabKey(SET.tabs[3])[0].includes("→"), true);
});

test("the outline read back from the deck: steps and minutes for the A4 sheet and the Meet background", async () => {
  const { llm } = fakeLlm([json(PLAN)]);
  const deck = await buildLessonDeck(llm, BRIEF, SET);
  const outline = lessonOutline(deck);
  assert.equal(outline.title, "Jana · Simple or continuous?");
  assert.equal(outline.aim, PLAN.aim);
  assert.equal(outline.totalMinutes, 60);
  assert.deepEqual(outline.steps[0], { title: "Rozehřátí", minutes: 5 });
  assert.deepEqual(outline.steps.at(-1), { title: "Vlastní věty", minutes: 8 });
  // Any other deck: its section titles.
  const other = checkDeck({ name: "Conditionals", sections: [{ title: "Lead-in (5 min)", cards: [] }, { title: "Practice", cards: [] }] });
  assert.deepEqual(lessonOutline(other).steps, [{ title: "Lead-in", minutes: 5 }, { title: "Practice" }]);
  assert.deepEqual(parseStepLine("Warm-up · 12 min"), { title: "Warm-up", minutes: 12 });
});

test("the homework link goes in the last section, once", async () => {
  const { llm } = fakeLlm([json(PLAN)]);
  const deck = await buildLessonDeck(llm, BRIEF, SET);
  const once = withHomeworkLink(deck, "https://vennmeet.dev/x/abc234defghj", "cs");
  const twice = withHomeworkLink(once, "https://vennmeet.dev/x/zzz234defghj", "cs");
  const last = twice.sections.at(-1)!.cards.filter((c) => c.kind === "note" && c.title === "Domácí úkol");
  assert.equal(last.length, 1);
  assert.ok(last[0].kind === "note" && last[0].text.endsWith("zzz234defghj"));
  assert.equal(deck.sections.at(-1)!.cards.length, 2, "the deck passed in is unchanged");
});

test("the planning chat: brief and materials with the teacher's first message, the last turns only", () => {
  const history = Array.from({ length: 25 }, (_, i) => ({ role: i % 2 ? ("assistant" as const) : ("user" as const), text: `turn ${i}` }));
  const req = chatRequest(BRIEF, history);
  assert.equal(req.messages.length, 17, "18 turns kept, minus the assistant turn at the front");
  assert.equal(req.messages[0].role, "user");
  assert.match(req.messages[0].text, /While I was walking home[\s\S]*THE TEACHER'S MESSAGE\nturn 8$/);
  assert.equal(req.messages[0].files?.[0].name, "unit5.pdf");
  assert.equal(req.messages.at(-1)!.text, "turn 24");
  assert.equal(req.system, chatSystemPrompt(BRIEF));
  assert.match(req.system!, /Write in Czech/);
  assert.match(req.system!, /Google Meet, taught with VennMeet/);
  assert.match(req.system!, /"Sestavit lekci"/);
  assert.match(chatSystemPrompt({ ...BRIEF, notesLanguage: "en" }), /Write in English[\s\S]*"Build the lesson"/);
  assert.throws(() => chatRequest(BRIEF, [{ role: "user", text: "a" }, { role: "assistant", text: "b" }]), /must end with the teacher's message/);
});

test("a plan a little over or under the lesson's minutes is fitted to it; one way off still goes back", async () => {
  const { fitPlanMinutes } = await import("./lessonDeck.js");
  const total = (p: typeof PLAN) => p.steps.reduce((a, s) => a + s.minutes, 0) + p.ownSentences.minutes;
  const over = { ...PLAN, steps: PLAN.steps.map((s) => ({ ...s, minutes: s.minutes + 2 })) };
  assert.ok(total(over) > 66 && total(over) <= 84, `test plan is a little over: ${total(over)}`);
  const fitted = fitPlanMinutes(over, 60) as typeof PLAN;
  assert.equal(total(fitted), 60);
  assert.ok(fitted.steps.every((s) => s.minutes >= 1));
  assert.notEqual(fitted, over, "a copy");
  const way = { ...PLAN, steps: PLAN.steps.map((s) => ({ ...s, minutes: 30 })) };
  assert.equal(fitPlanMinutes(way, 60), way, "way off: unchanged, for the check to send back");
  assert.equal(fitPlanMinutes(PLAN, 60), PLAN, "already right: unchanged");
  const odd = { steps: "x" };
  assert.equal(fitPlanMinutes(odd, 60), odd, "not a plan: unchanged");
});
