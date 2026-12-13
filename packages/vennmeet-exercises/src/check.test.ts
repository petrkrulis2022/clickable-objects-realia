import { test } from "node:test";
import assert from "node:assert/strict";
import { answerReadings, answersMatch, isAccepted, normalizeAnswer } from "./check.js";

test("capitals, curly apostrophes, punctuation and spaces don't matter", () => {
  assert.equal(normalizeAnswer("  Was   WATCHING. "), "was watching");
  assert.equal(normalizeAnswer("I’m cooking dinner right now!"), "i'm cooking dinner right now");
  assert.equal(normalizeAnswer("The phone is ringing. — OK, I will get it!"), "the phone is ringing ok i will get it");
  assert.equal(normalizeAnswer("‘Hello,’ she said"), "hello she said", "quotation marks are not apostrophes");
  assert.ok(answersMatch("Will Pass", "will pass"));
  assert.ok(answersMatch("At nine last night, we were watching a film", "At nine last night we were watching a film."));
  assert.ok(answersMatch("well-known", "well known"));
});

test("contractions count, as the lesson pages accepted them (the ok lists in data.py)", () => {
  assert.ok(answersMatch("'m trying", "am trying"));
  assert.ok(answersMatch("’ll be dancing", "will be dancing"));
  assert.ok(answersMatch("'d never eaten", "had never eaten"));
  assert.ok(answersMatch("'ve lost", "have lost"));
  assert.ok(answersMatch("'ll have practised", "will have practised"));
  assert.ok(answersMatch("I'm cooking dinner right now.", "I am cooking dinner right now"));
  assert.ok(answersMatch("Don't disturb him, he's studying right now.", "Do not disturb him, he is studying right now"));
  assert.ok(answersMatch("We won't go", "we will not go"));
  assert.ok(answersMatch("I can't", "I cannot"));
  assert.ok(answersMatch("I can not", "I can't"));
  assert.ok(answersMatch("Let's go", "let us go"));
  assert.ok(answersMatch("She's finished", "she has finished"), "'s can be has");
  assert.ok(answersMatch("She's tired", "she is tired"), "or is");
  assert.ok(answersMatch("I'd like tea", "I would like tea"), "'d can be would");
  assert.ok(answersMatch("At nine o'clock", "at nine o’clock"));
  assert.ok(answersMatch("Peter's book", "Peter’s book"));
});

test("wrong answers stay wrong", () => {
  assert.equal(answersMatch("had eaten never", "had never eaten"), false);
  assert.equal(answersMatch("watched", "was watching"), false);
  assert.equal(answersMatch("will be passing", "will pass"), false);
  assert.equal(answersMatch("", "went"), false);
  assert.equal(answersMatch("   ", "went"), false);
  assert.equal(answersMatch("?!", "went"), false);
  assert.equal(answersMatch("am trying", "'m trying to"), false);
});

test("an item's accepted answers count too", () => {
  const item = { answer: "will have practised", accept: ["will have practiced"] };
  assert.ok(isAccepted("'ll have practiced", item));
  assert.ok(isAccepted("Will have practised.", item));
  assert.equal(isAccepted("will practise", item), false);
  assert.ok(isAccepted("went", { answer: "went" }));
});

test("readings: every way of reading the contractions, and never an explosion", () => {
  assert.deepEqual([...answerReadings("he's")].sort(), ["he has", "he is"]);
  assert.deepEqual([...answerReadings("I'd")].sort(), ["i had", "i would"]);
  // 20 ambiguous words would be a million readings: capped.
  assert.ok(answerReadings(Array(20).fill("she's").join(" ")).size <= 256);
});
