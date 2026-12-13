import { test } from "node:test";
import assert from "node:assert/strict";
import type { Deck } from "@vennmeet/shared";
import { Transcript, buildLiveHelpPrompt, canSuggest, parseCues, readyTurn, storiesText, turnKey } from "./liveHelp";

test("a real interview gets no suggestions until the interviewer has been told; practice always does", () => {
  assert.equal(canSuggest("real", false), false);
  assert.equal(canSuggest("real", true), true);
  assert.equal(canSuggest("practice", false), true);
});

test("an interviewer's question is ready after a short pause, a statement after a longer one", () => {
  const t = new Transcript();
  t.update("b1", "Jana Nováková", false, "Tell me about a time you disagreed with your manager?", 1000);
  assert.equal(readyTurn(t, 1500, new Set()), null, "still within the pause");
  assert.equal(readyTurn(t, 2300, new Set())?.id, "b1");

  t.update("b2", "Jana Nováková", false, "So we have a team of twelve people here", 5000);
  assert.equal(readyTurn(t, 6300, new Set()), null, "a statement needs a longer pause");
  assert.equal(readyTurn(t, 7300, new Set())?.id, "b2");
});

test("a growing caption restarts the pause, and a turn is answered only once", () => {
  const t = new Transcript();
  t.update("b1", "Jana", false, "What would you", 1000);
  t.update("b1", "Jana", false, "What would you do in your first month?", 1800);
  assert.equal(readyTurn(t, 2500, new Set()), null);
  const turn = readyTurn(t, 3100, new Set());
  assert.ok(turn);
  assert.equal(readyTurn(t, 4000, new Set([turnKey(turn!)])), null);
});

test("the applicant's own words and very short bits never trigger cues", () => {
  const t = new Transcript();
  t.update("b1", "Jana", false, "Tell me about yourself?", 0);
  t.update("b2", "You", true, "Sure, I studied economics in Brno", 500);
  assert.equal(readyTurn(t, 9000, new Set()), null);
  const u = new Transcript();
  u.update("b1", "Jana", false, "Okay, great.", 0);
  assert.equal(readyTurn(u, 9000, new Set()), null);
});

test("only the last three minutes are kept", () => {
  const t = new Transcript();
  t.update("old", "Jana", false, "Welcome and thanks for coming today", 0);
  t.update("new", "Jana", false, "Why do you want this job?", 200_000);
  assert.deepEqual(t.recent().map((b) => b.id), ["new"]);
});

const stories: Deck = {
  id: "d", name: "My stories", template: "interview-stories", visibility: "private", createdAt: "", updatedAt: "",
  sections: [{ id: "s", title: "Stories", cards: [
    { id: "c1", kind: "list", title: "A time I disagreed", lines: ["Situation: the release date was unrealistic", "Task: ", "Result: we shipped two weeks later, no bugs"] },
    { id: "c2", kind: "note", title: "Why this job", text: "" },
  ] }],
};

test("the stories sent to the AI are the applicant's own lines; empty lines and empty notes are left out", () => {
  const text = storiesText([stories]);
  assert.match(text, /## A time I disagreed/);
  assert.match(text, /the release date was unrealistic/);
  assert.doesNotMatch(text, /Task:/);
  assert.doesNotMatch(text, /Why this job/);
});

test("the prompt names who said what and forbids invented experience", () => {
  const t = new Transcript();
  t.update("b1", "Jana", false, "Tell me about a disagreement?", 0);
  t.update("b0", "You", true, "Hello!", 0);
  const p = buildLiveHelpPrompt(t.recent()[0], t.recent(), storiesText([stories]), "Project manager, Brno");
  assert.match(p.system, /Never invent experience/);
  assert.match(p.user, /Interviewer: Tell me about a disagreement\?/);
  assert.match(p.user, /Applicant: Hello!/);
  assert.match(p.user, /<job_ad>\nProject manager, Brno/);
});

test("cues are read from the reply, also half-way through streaming", () => {
  assert.deepEqual(parseCues("Story: A time I disagreed\n- Unrealistic date, said so early\n- Proposed two weeks more\n- Shipped, no bugs"), {
    story: "A time I disagreed",
    cues: ["Unrealistic date, said so early", "Proposed two weeks more", "Shipped, no bugs"],
  });
  assert.deepEqual(parseCues("Story: none\n- Be honest: not yet"), { story: null, cues: ["Be honest: not yet"] });
  assert.deepEqual(parseCues("Story: A time I dis"), { story: "A time I dis", cues: [] });
  assert.equal(parseCues("- a\n- b\n- c\n- d").cues.length, 3);
});
