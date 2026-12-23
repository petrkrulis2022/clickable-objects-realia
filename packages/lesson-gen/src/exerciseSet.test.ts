import { test } from "node:test";
import assert from "node:assert/strict";
import { validateExerciseSet } from "@vennmeet/exercises";
import { buildExerciseSet, checkStudioSet, copiedFromMaterials } from "./exerciseSet.js";
import { GenerationError, type ProgressEvent } from "./generate.js";
import { extractJson } from "./json.js";
import { NEW_NOT_COPIED } from "./prompts.js";
import { BRIEF, fakeLlm, SET } from "./testing.js";

const json = (v: unknown) => JSON.stringify(v);

test("JSON is found in a fence, in plain text and with a sentence around it; anything else is a problem", () => {
  assert.deepEqual(extractJson('```json\n{"a":1}\n```'), { ok: true, value: { a: 1 } });
  assert.deepEqual(extractJson('Here it is: {"a":{"b":2}} Hope it helps.'), { ok: true, value: { a: { b: 2 } } });
  assert.deepEqual(extractJson(" {\"a\":1} "), { ok: true, value: { a: 1 } });
  assert.equal(extractJson("").ok, false);
  assert.match((extractJson("no json at all") as { problem: string }).problem, /no JSON object/);
  assert.match((extractJson('{"a": 1,}') as { problem: string }).problem, /isn't valid JSON/);
});

test("valid the first time: one request, with the rule, the brief, the PDFs and the links; the brief's level and language win", async () => {
  const { llm, requests } = fakeLlm([json({ ...SET, level: "C2", studentLanguage: "German", id: "abc234defghj" })]);
  const events: ProgressEvent[] = [];
  const set = await buildExerciseSet(llm, BRIEF, { onProgress: (e) => events.push(e) });
  assert.equal(requests.length, 1);
  assert.equal(set.level, "B1");
  assert.equal(set.studentLanguage, "Czech");
  assert.equal(set.studentLanguageCode, "cs");
  assert.equal(set.id, undefined, "an id is the relay's to give");
  assert.ok(validateExerciseSet(set).ok);
  const req = requests[0];
  assert.ok(req.system!.includes(NEW_NOT_COPIED), "the not-copied rule is in the prompt");
  assert.match(req.system!, /"choose", "choose-drag", "drag", "say", "translate"/);
  const msg = req.messages[0];
  assert.equal(msg.role, "user");
  assert.deepEqual(msg.files, [{ name: "unit5.pdf", mediaType: "application/pdf", data: "JVBERi0xLjQK" }]);
  assert.match(msg.text, /Student's name: Jana/);
  assert.match(msg.text, /While I was walking home/);
  assert.match(msg.text, /You cannot open them[\s\S]*https:\/\/example.com\/unit5 \(the listening\)/);
  assert.deepEqual(events.map((e) => e.stage), ["asking", "writing", "checking", "done"]);
});

test("invalid, then fixed on the second try: the problems go back with the first answer", async () => {
  const bad = structuredClone(SET);
  (bad.tabs[0].items[0] as { answer: string }).answer = "<b>was watching</b>";
  const { llm, requests } = fakeLlm([json(bad), json(SET)]);
  const set = await buildExerciseSet(llm, BRIEF);
  assert.equal(set.title, SET.title);
  assert.equal(requests.length, 2);
  const [first, assistant, fix] = requests[1].messages;
  assert.deepEqual(first, requests[0].messages[0], "the same brief and materials again");
  assert.deepEqual(assistant, { role: "assistant", text: json(bad) });
  assert.equal(fix.role, "user");
  assert.match(fix.text, /^Your JSON can't be used yet/);
  assert.match(fix.text, /- set\.tabs\[0\]\.items\[0\]\.answer: must be plain text/);
});

test("an answer that isn't JSON at all is retried too", async () => {
  const { llm, requests } = fakeLlm(["Sorry, here is a summary instead.", "```json\n" + json(SET) + "\n```"]);
  await buildExerciseSet(llm, BRIEF);
  assert.match(requests[1].messages[2].text, /no JSON object/);
});

test("invalid twice: an error that carries the problems and the raw answer", async () => {
  const wrongOrder = { ...SET, tabs: [...SET.tabs].reverse() };
  const { llm, requests } = fakeLlm([json(wrongOrder), "still not { json"]);
  await assert.rejects(buildExerciseSet(llm, BRIEF), (err: unknown) => {
    assert.ok(err instanceof GenerationError);
    assert.equal(err.kind, "invalid");
    assert.equal(err.raw, "still not { json");
    assert.match(err.problems[0], /isn't valid JSON|no JSON object/);
    assert.equal(err.attempts.length, 2);
    assert.match(err.attempts[0].problems[0], /must be five tabs of these kinds, in this order/);
    assert.equal(err.attempts[0].raw, json(wrongOrder));
    return true;
  });
  assert.equal(requests.length, 2, "never a third try");
});

test("a refusal and an answer cut off at the length limit are reported at once, as what they are", async () => {
  const refused = fakeLlm([{ text: "I can't help with that.", stopped: "refusal" }]);
  await assert.rejects(buildExerciseSet(refused.llm, BRIEF), (err: unknown) => err instanceof GenerationError && err.kind === "refusal" && err.raw === "I can't help with that." && /declined/.test(err.message));
  assert.equal(refused.requests.length, 1);
  const cut = fakeLlm([{ text: '{"title": "Simple or', stopped: "length" }]);
  await assert.rejects(buildExerciseSet(cut.llm, BRIEF), (err: unknown) => err instanceof GenerationError && err.kind === "length" && err.raw === '{"title": "Simple or' && /cut off/.test(err.message));
  assert.equal(cut.requests.length, 1);
});

test("the studio's rules: five kinds in order, enough items, a wrong word for each word bank, every choice used", () => {
  assert.ok(checkStudioSet(SET, BRIEF).ok, "EXAMPLE_SET passes");
  const s = structuredClone(SET);
  s.tabs[0].items = s.tabs[0].items.slice(0, 3);
  delete (s.tabs[2].items[1] as { distractor?: string }).distractor;
  (s.tabs[1].items[0] as { distractor: string }).distractor = "Will Win";
  s.tabs[1].items.forEach((i) => ((i as { choice: number }).choice = 0));
  const r = checkStudioSet(s, BRIEF);
  assert.ok(!r.ok);
  assert.deepEqual(r.problems, [
    "set.tabs[0].items: needs at least 4 items",
    'set.tabs[1].choices[1]: "Continuous" is the right choice for no item; use every choice at least once',
    "set.tabs[1].items[0].distractor: must be a wrong answer, not the answer itself",
    "set.tabs[2].items[1].distractor: needed, so the word bank has a wrong word for this gap",
  ]);
});

test("a sentence copied word for word from the teacher's text is refused; a new one on the same grammar isn't", () => {
  const s = structuredClone(SET);
  const item = s.tabs[0].items[0] as { before: string; answer: string; after: string };
  Object.assign(item, { before: "While I", answer: "was walking", after: "home, it started to rain." });
  const brief = { ...BRIEF, materials: [{ kind: "text" as const, name: "book.txt", text: "Exercise 3. WHILE I WAS WALKING home – it started to rain!" }] };
  assert.deepEqual(copiedFromMaterials(s, brief.materials), ["set.tabs[0].items[0]: this sentence is in the teacher's materials word for word. Write a new sentence that practises the same language."]);
  assert.deepEqual(copiedFromMaterials(SET, brief.materials), []);
  assert.deepEqual(copiedFromMaterials(s, [{ kind: "pdf", name: "a.pdf", data: "AAAA" }]), [], "a PDF can't be compared here");
  const short = structuredClone(SET);
  Object.assign(short.tabs[4].items[0], { answer: "It started to rain." });
  assert.deepEqual(copiedFromMaterials(short, brief.materials), [], "a short common sentence isn't a copy");
});

test("extras: the tabs follow the brief; transformations are 2–5 words with the key word; the teacher's sentences come as written", async () => {
  const { expectedKinds, studioSetProblems, partFourWords } = await import("./exerciseSet.js");
  const brief = { ...BRIEF, extras: ["read", "transform", "correct"] as ("read" | "transform" | "correct")[], ownSentences: ["Věta jedna.", "Věta dvě."] };
  assert.deepEqual(expectedKinds(brief), ["choose", "choose-drag", "drag", "say", "translate", "read", "say", "correct", "translate"]);
  assert.equal(partFourWords("didn't mean to break"), 5);
  assert.equal(partFourWords("asked me to"), 3);
  const text = Array.from({ length: 160 }, (_, i) => `word${i}`).join(" ");
  const set = structuredClone(SET);
  set.tabs.push(
    { kind: "read", title: "Read and choose", text, items: Array.from({ length: 5 }, (_, i) => ({ question: `Q${i}?`, options: ["a", "b", "c", "d"], answer: 0 })) },
    { kind: "say", title: "Key word transformations", items: Array.from({ length: 4 }, (_, i) => ({ before: `I broke it ${i}. → I`, answer: "didn't mean to break", after: "it.", hint: "MEAN" })) },
    { kind: "correct", title: "Correct the mistake", items: Array.from({ length: 4 }, (_, i) => ({ prompt: `He go home ${i}.`, answer: `He goes home ${i}.` })) },
    { kind: "translate", title: "Your sentences", items: [{ prompt: "Věta jedna.", answer: "Sentence one." }, { prompt: "Věta dvě.", answer: "Sentence two." }] },
  );
  assert.deepEqual(studioSetProblems(set, { ...brief, materials: [] }), []);
  const bad = structuredClone(set);
  (bad.tabs[6].items[0] as { answer: string }).answer = "did not mean to break it now";
  (bad.tabs[6].items[1] as { hint: string }).hint = "mean";
  (bad.tabs[8].items[1] as { prompt: string }).prompt = "Jiná věta.";
  const p = studioSetProblems(bad, { ...brief, materials: [] }).join(" | ");
  assert.match(p, /tabs\[6\]\.items\[0\]\.answer: 2 to 5 words/);
  assert.match(p, /tabs\[6\]\.items\[1\]\.hint: the key word, in CAPITALS/);
  assert.match(p, /the teacher's sentence 2 must be the prompt/);
  assert.match(studioSetProblems(SET, { ...brief, materials: [] }).join(" | "), /must be 9 tabs/);
});
