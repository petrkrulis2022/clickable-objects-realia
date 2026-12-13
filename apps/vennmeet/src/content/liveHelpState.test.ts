import { test } from "node:test";
import assert from "node:assert/strict";
import { LIVE_HELP as T } from "../copy";
import { DISCLOSURE_LINE } from "./liveHelp";
import { disclosureFor, initialState, isDisclosed, isRepeatTurn, liveHelpMode, mayAsk, shortQuestion, viewOf, type LiveHelpState } from "./liveHelpState";

const AI = { connected: true, label: "Claude (Anthropic)" };

test("practice only in a VennMeet interview room with the coach in it; every other call is a real interview", () => {
  assert.equal(liveHelpMode("interview", 2), "practice");
  assert.equal(liveHelpMode("interview", 1), "real", "a room opened alone is no practice");
  assert.equal(liveHelpMode("interview", 0), "real");
  assert.equal(liveHelpMode("meeting", 2), "real");
  assert.equal(liveHelpMode("lesson", 2), "real");
  assert.equal(liveHelpMode(null, 0), "real", "no VennMeet room at all");
  assert.equal(liveHelpMode(undefined, 3), "real");
});

test("a real interview asks nothing until the line is in the chat; practice asks right away", () => {
  const real = initialState("real", AI);
  assert.equal(real.disclosure, "needed");
  assert.equal(mayAsk(real), false);
  for (const d of ["posting", "manual"] as const) assert.equal(mayAsk({ ...real, disclosure: d }), false, d);
  assert.equal(mayAsk({ ...real, disclosure: "posted" }), true);
  assert.equal(mayAsk({ ...real, disclosure: "confirmed" }), true);

  const practice = initialState("practice", AI);
  assert.equal(practice.disclosure, "not-needed");
  assert.equal(mayAsk(practice), true);
  assert.equal(mayAsk({ ...practice, paused: true }), false, "paused");
  assert.equal(mayAsk({ ...practice, ai: { connected: false, label: "" } }), false, "no AI connected");
});

test("leaving the practice room makes it a real interview: the line is needed, unless it is already in the chat", () => {
  assert.equal(disclosureFor("real", "not-needed"), "needed");
  assert.equal(disclosureFor("real", "posted"), "posted");
  assert.equal(disclosureFor("real", "confirmed"), "confirmed");
  assert.equal(disclosureFor("practice", "needed"), "not-needed");
  assert.equal(disclosureFor("practice", "manual"), "manual");
  assert.equal(isDisclosed({ disclosure: "manual" }), false);
});

function withReply(s: LiveHelpState, reply: string, question = "Tell me about a time you disagreed with your manager?"): LiveHelpState {
  return { ...s, question, reply, storyDecks: 1, captions: "on" };
}

test("when posting fails, the panel shows the line to send by hand, and no cues until it's in the chat", () => {
  const s = withReply({ ...initialState("real", AI), disclosure: "manual" }, "Story: A time I disagreed\n- Said so early");
  const v = viewOf(s);
  assert.deepEqual(v.disclosure, { line: DISCLOSURE_LINE, manual: true });
  assert.deepEqual(v.cues, []);
  assert.equal(v.question, null);
  assert.equal(v.story, null);
  assert.equal(v.placeholder, T.waitingForChat);
  assert.ok(v.status.some((c) => c.text === T.notTold && !c.ok));
});

test("cues stream in: the story and up to three cues from the reply so far", () => {
  const s = withReply({ ...initialState("real", AI), disclosure: "posted", streaming: true }, "Story: A time I disagreed\n- Unrealistic date, said so\n- Proposed two");
  const v = viewOf(s);
  assert.equal(v.disclosure, null);
  assert.equal(v.story, T.yourStory("A time I disagreed"));
  assert.deepEqual(v.cues, ["Unrealistic date, said so", "Proposed two"]);
  assert.equal(v.question, "Tell me about a time you disagreed with your manager?");
  assert.equal(v.placeholder, null);
  assert.ok(v.status.some((c) => c.text === T.told && c.ok));
});

test("status and hints: captions off, AI not connected, no stories; practice has no chat line to show", () => {
  const s: LiveHelpState = { ...initialState("practice", { connected: false, label: "" }), captions: "off" };
  const v = viewOf(s);
  assert.deepEqual(v.status.map((c) => c.text), [T.captionsOff, T.aiOff, T.practice]);
  assert.deepEqual(v.hints, [T.captionsHint, T.aiHint, T.noStoriesHint]);
  assert.equal(v.disclosure, null);
  assert.equal(v.placeholder, T.listening);
});

test("pause and errors", () => {
  const paused = viewOf({ ...initialState("practice", AI), paused: true, storyDecks: 1 });
  assert.equal(paused.pauseLabel, T.resume);
  assert.equal(paused.placeholder, T.paused);
  const failed = viewOf({ ...withReply(initialState("practice", AI), ""), error: "Claude refused the key. Check it, or make a new one." });
  assert.equal(failed.error, "Claude refused the key. Check it, or make a new one.");
  assert.equal(failed.placeholder, null);
  assert.equal(viewOf(withReply(initialState("practice", AI), "", "Hello there everyone, welcome")).placeholder, T.noCues);
  assert.equal(viewOf({ ...withReply(initialState("practice", AI), ""), streaming: true }).placeholder, T.thinking);
});

test("a long turn is shortened to its end, where the question is", () => {
  assert.equal(shortQuestion("Why this job?"), "Why this job?");
  const long = "Thanks for coming in today, we have a team of twelve people and we work across three countries with a lot of travel. So tell me, why do you want this job?";
  assert.equal(shortQuestion(long, 80), "…So tell me, why do you want this job?");
  const oneSentence = "So what I would really like to understand from you is how you would go about planning the first ninety days in a role like this one with a team you have never met";
  const s = shortQuestion(oneSentence, 60);
  assert.ok(s.startsWith("…") && s.length <= 60, s);
  assert.ok(oneSentence.endsWith(s.slice(1)));
});

test("Meet's late corrections to the same block are not a new question", () => {
  assert.equal(isRepeatTurn({ id: "c1", text: "why do you want this job" }, { id: "c1", text: "Why do you want this job?" }), true);
  assert.equal(isRepeatTurn({ id: "c1", text: "Why do you want this job?" }, { id: "c1", text: "Why do you want this job? And why now?" }), false);
  assert.equal(isRepeatTurn({ id: "c1", text: "Why?" }, { id: "c2", text: "Why?" }), false);
  assert.equal(isRepeatTurn(null, { id: "c1", text: "Why?" }), false);
});
