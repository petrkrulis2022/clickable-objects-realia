import { test } from "node:test";
import assert from "node:assert/strict";
import { EXAMPLE_SET } from "./examples.js";
import { seededRandom, seededShuffle, wordBank } from "./shuffle.js";

test("the same seed gives the same order, every time; another seed another order", () => {
  const words = ["was watching", "will call", "is sleeping", "saw", "goes", "will be lying"];
  const a = seededShuffle(words, "set#1");
  assert.deepEqual(seededShuffle(words, "set#1"), a);
  assert.deepEqual([...a].sort(), [...words].sort(), "the same words");
  assert.deepEqual(words[0], "was watching", "the input is left as it is");
  const orders = new Set(["a", "b", "c", "d", "e", "f", "g", "h"].map((s) => seededShuffle(words, s).join("|")));
  assert.ok(orders.size > 4, "different seeds mostly give different orders");
});

test("numbers are in [0, 1) and spread out", () => {
  const rand = seededRandom(42);
  const buckets = [0, 0, 0, 0];
  for (let i = 0; i < 4000; i++) {
    const x = rand();
    assert.ok(x >= 0 && x < 1);
    buckets[Math.floor(x * 4)]++;
  }
  for (const b of buckets) assert.ok(b > 850 && b < 1150, `bucket ${b}`);
});

test("word banks: answers only for choose; answers, distractors and extra words for the drag kinds; none for the rest", () => {
  const set = { ...EXAMPLE_SET, id: "abc234defghj" };
  const [choose, chooseDrag, drag, say, translate] = set.tabs;
  assert.deepEqual(wordBank(set, choose, 0).sort(), choose.items.map((i) => i.answer).sort());
  const expected = chooseDrag.items.flatMap((i) => ("distractor" in i && i.distractor ? [i.answer, i.distractor] : [i.answer]));
  assert.deepEqual(wordBank(set, chooseDrag, 1).sort(), expected.sort());
  assert.equal(wordBank(set, drag, 2).length, 12);
  assert.deepEqual(wordBank(set, { ...drag, extraWords: ["were skiing"] }, 2).filter((w) => w === "were skiing"), ["were skiing"]);
  assert.deepEqual(wordBank(set, say, 3), []);
  assert.deepEqual(wordBank(set, translate, 4), []);
  // Stable for a saved set, and not just the answers in their own order.
  assert.deepEqual(wordBank(set, chooseDrag, 1), wordBank(set, chooseDrag, 1));
  assert.notDeepEqual(wordBank(set, choose, 0), choose.items.map((i) => i.answer));
});
