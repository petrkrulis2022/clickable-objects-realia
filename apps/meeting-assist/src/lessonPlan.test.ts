import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FLAG_CHECK, FLAG_NOT_IN_PDF, countFlags, validatePack, type LessonPack } from "@realia/shared";
import { checkKeepWords, draftLessonPlan, LESSON_PLAN_SCHEMA, normaliseForCompare, pdfHaystacks } from "./lessonPlan.js";
import { GeneratorError } from "./realiaLesson.js";
import { scriptedLlm } from "./testSupport.js";

const FIXTURES = join(import.meta.dirname, "fixtures");
const noKey = readFileSync(join(FIXTURES, "lesson-plan-no-key.txt"), "utf8");
const withKey = readFileSync(join(FIXTURES, "lesson-plan-with-key.txt"), "utf8");
const ok = (lesson: unknown) => ({ text: JSON.stringify(lesson) });
const emptySlide = { heading: "", subheading: "", lines: [] as string[] };
const emptyGap = { sentences: [] as { text: string; answers: string[] }[], bank: [] as string[] };

const PLANTED = '"Isn\'t grammar wonderful?"';

/** What a faithful model returns for the no-key plan — plus one invented line, planted. */
function modelForNoKey(answers: { p1: string; p2: string }) {
  return {
    title: "Third conditional",
    stages: [
      {
        kind: "talk",
        title: "Lead-in",
        minutes: 5,
        notes: [
          {
            title: "Lead-in — say this",
            lines: [
              'Say: "Have you ever wished that something in the past had been different?"',
              'Then tell the story: "Last month I left the house late and I missed my flight."',
              'Ask: "What would you have done?"',
              PLANTED,
            ],
          },
        ],
        slide: emptySlide,
        gap: emptyGap,
      },
      {
        kind: "slide",
        title: "Examples",
        minutes: 5,
        notes: [],
        slide: { heading: "Third conditional — examples", subheading: "", lines: ["If I had studied harder, I would have passed the exam.", "If I had known about the party, I would have come."] },
        gap: emptyGap,
      },
      {
        kind: "slide",
        title: "Practice",
        minutes: 10,
        notes: [
          {
            title: "Answers",
            lines: [
              `1. If I ___ (leave) earlier, I ___ (not miss) my flight. → ${answers.p1}`,
              `2. If she ___ (reply) to my message, I ___ (not worry) so much. → ${answers.p2}`,
            ],
          },
        ],
        slide: {
          heading: "Practice",
          subheading: "",
          lines: ["1. If I ___ (leave) earlier, I ___ (not miss) my flight.", "2. If she ___ (reply) to my message, I ___ (not worry) so much."],
        },
        gap: emptyGap,
      },
      {
        kind: "gap",
        title: "Modals",
        minutes: 10,
        notes: [{ title: "Run it", lines: ["Fill the gaps with a word from the box."] }],
        slide: emptySlide,
        gap: {
          sentences: [
            { text: "1. If you had lent me your car, I ___ have got there faster.", answers: ["could"] },
            { text: "2. If she had studied more, she ___ have passed.", answers: ["might"] },
          ],
          bank: ["could", "might", "must", "will"],
        },
      },
    ],
  };
}

function allLines(pack: LessonPack): string[] {
  return [
    ...pack.items.flatMap((i) => (i.notes ?? []).flatMap((c) => c.lines)),
    ...pack.items.flatMap((i) => i.slide?.lines ?? []),
    ...pack.items.filter((i) => i.kind === "gap").map((i) => i.prompt),
    ...pack.draggables.map((d) => d.label),
  ];
}

test("keep words: every unflagged line is in her plan; an invented one is flagged; model-written answers say so", async () => {
  const llm = scriptedLlm([ok(modelForNoKey({ p1: `had left / wouldn't have missed ${FLAG_CHECK}`, p2: `had replied / wouldn't have worried ${FLAG_CHECK}` }))]);
  const draft = await draftLessonPlan({ packId: "lesson-plan-1", text: noKey }, llm);

  assert.equal(draft.unchecked, false);
  const hay = pdfHaystacks(noKey);
  for (const line of allLines(draft.pack)) {
    if (line.includes("⚑")) continue;
    const head = line.split("→")[0];
    assert.ok(hay.some((h) => h.includes(normaliseForCompare(head))), `an unflagged line is not in the plan: ${line}`);
  }
  const planted = allLines(draft.pack).find((l) => l.startsWith(PLANTED))!;
  assert.equal(planted, `${PLANTED} ${FLAG_NOT_IN_PDF}`, "the invented sentence comes back marked");
  const written = allLines(draft.pack).filter((l) => l.includes("→") && l.includes("(leave)") || l.includes("(reply)") && l.includes("→"));
  assert.ok(written.length === 2 && written.every((l) => l.endsWith(FLAG_CHECK)), "every model-written answer ends ⚑ check");
  assert.deepEqual(draft.flags, { check: 2, notInPdf: 1 });
  assert.deepEqual(countFlags(draft.pack), draft.flags);

  // A flagged draft can be reviewed, never saved or played.
  assert.deepEqual(validatePack(draft.pack, { allowFlags: true }), []);
  assert.ok(validatePack(draft.pack).some((p) => /⚑/.test(p)));
});

test("answers moved, not written: with the key at the back, answers sit next to their exercises with no ⚑", async () => {
  const model = modelForNoKey({ p1: "had left / wouldn't have missed", p2: "had replied / wouldn't have worried" });
  model.stages[0].notes[0].lines.pop(); // no planted line this time
  const draft = await draftLessonPlan({ packId: "lesson-plan-2", text: withKey }, scriptedLlm([ok(model)]));
  assert.deepEqual(draft.flags, { check: 0, notInPdf: 0 });
  const practice = draft.pack.items.find((i) => i.prompt === "Practice")!;
  assert.deepEqual(practice.notes![0].lines.map((l) => l.split("→")[1].trim()), ["had left / wouldn't have missed", "had replied / wouldn't have worried"]);
  assert.deepEqual(validatePack(draft.pack), [], "a clean draft is a loadable lesson");
});

test("an answer the model claims came from her plan, but didn't, is caught", () => {
  const pack = {
    id: "x",
    title: "x",
    translationLang: "",
    scenery: [],
    draggables: [],
    zones: [],
    backdrops: {},
    sentenceTemplate: "",
    cards: [],
    items: [{ id: "a", kind: "talk" as const, prompt: "a", pairs: [], notes: [{ title: "k", lines: ["1. If I ___ (leave) earlier, I ___ (not miss) my flight. → had gone / wouldn't have missed"] }] }],
  };
  const checked = checkKeepWords(pack, withKey);
  assert.ok(checked.items[0].notes![0].lines[0].endsWith(FLAG_NOT_IN_PDF));
});

test("a word bank becomes a real gap item: her sentences, her chips, and the unused entries as wrong chips", async () => {
  const draft = await draftLessonPlan({ packId: "lesson-plan-3", text: withKey }, scriptedLlm([ok(modelForNoKey({ p1: "had left", p2: "had replied" }))]));
  const gap = draft.pack.items.find((i) => i.kind === "gap")!;
  assert.equal(gap.prompt, "1. If you had lent me your car, I [1] have got there faster. 2. If she had studied more, she [2] have passed.");
  const label = new Map(draft.pack.draggables.map((d) => [d.id, d.label]));
  assert.deepEqual(gap.pairs.map((p) => label.get(p.objectId)), ["could", "might"]);
  assert.deepEqual(gap.distractors!.map((d) => label.get(d)), ["must", "will"]);
});

test("a fill-in with no usable word bank stays her sentences on a slide, with the answers in her notes", async () => {
  const model = modelForNoKey({ p1: "had left", p2: "had replied" });
  model.stages[3].gap.bank = ["could", "might"]; // no wrong entries: the last gap would go in by elimination
  const draft = await draftLessonPlan({ packId: "lesson-plan-4", text: withKey }, scriptedLlm([ok(model)]));
  const modals = draft.pack.items.find((i) => i.prompt === "Modals")!;
  assert.equal(modals.kind, "slide");
  assert.deepEqual(modals.slide!.lines, ["1. If you had lent me your car, I ___ have got there faster.", "2. If she had studied more, she ___ have passed."]);
  assert.ok(modals.notes!.some((c) => c.title === "Answers" && c.lines[0].endsWith("→ could")));
});

test("a scanned PDF (no text layer) still drafts, and says it could not be checked", async () => {
  const llm = scriptedLlm([ok(modelForNoKey({ p1: "had left", p2: "had replied" }))]);
  const draft = await draftLessonPlan({ packId: "lesson-plan-5", text: "", pdfBase64: "JVBERi0xLjQK" }, llm);
  assert.equal(draft.unchecked, true);
  assert.deepEqual(draft.flags, { check: 0, notInPdf: 0 });
  assert.equal(llm.calls[0].content[0].type, "document", "the PDF itself goes to the model, first");
});

test("an answer on a slide is sent back once; twice, and the error carries the problems and the raw output", async () => {
  const bad = modelForNoKey({ p1: "had left", p2: "had replied" });
  bad.stages[1].slide.lines[0] = "If I ___ studied → had";
  const good = modelForNoKey({ p1: "had left", p2: "had replied" });
  const retried = await draftLessonPlan({ packId: "lesson-plan-6", text: withKey }, scriptedLlm([ok(bad), ok(good)]));
  assert.equal(retried.attempts, 2);

  const llm = scriptedLlm([ok(bad), ok(bad)]);
  await assert.rejects(
    draftLessonPlan({ packId: "lesson-plan-7", text: withKey }, llm),
    (err: unknown) => err instanceof GeneratorError && err.problems.some((p) => /carries an answer/.test(p)) && err.raw.includes("→ had"),
  );
  const retryText = llm.calls[1].content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
  assert.match(retryText, /carries an answer/);
});

test("the lesson-plan schema only uses what structured outputs supports", () => {
  function walk(node: unknown, path: string) {
    if (!node || typeof node !== "object") return;
    const n = node as Record<string, unknown>;
    for (const key of ["minimum", "maximum", "minLength", "maxLength", "minItems", "maxItems", "pattern"]) assert.ok(!(key in n), `${path} uses "${key}"`);
    if (n.type === "object") {
      assert.equal(n.additionalProperties, false, path);
      assert.deepEqual([...(n.required as string[])].sort(), Object.keys(n.properties as object).sort(), path);
    }
    for (const [k, v] of Object.entries(n)) walk(v, `${path}.${k}`);
  }
  walk(LESSON_PLAN_SCHEMA, "plan");
});
