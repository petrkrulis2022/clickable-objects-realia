import { test } from "node:test";
import assert from "node:assert/strict";
import { buildExplainDeck, checkExplainDeck, richRuns } from "./explainSlides.js";
import { SET, fakeLlm } from "./testing.js";

const GOOD = {
  slides: [
    { layout: "table", kicker: "Comparatives", title: "Bigger, more relaxing", head: ["adjective", "comparative"], rows: [["cheap", "*cheaper*"], ["relaxing", "*more* relaxing"]] },
    { layout: "compare", kicker: "-ed or -ing?", title: "How I feel, or what causes it", cards: [{ heading: "-ed", sub: "a feeling", lines: ["I'm *bored*."] }, { heading: "-ing", lines: ["The film is *boring*."] }] },
    { layout: "rule", kicker: "as … as", title: "The same, or less", points: ["*as good as* = the same", "*not as good as* = less"] },
    { layout: "mistakes", kicker: "Careful", title: "Typical mistakes", pairs: [{ wrong: "more cheaper", right: "cheaper" }, { wrong: "many better", right: "much better", why: "much, not many" }] },
  ],
};

test("slides: four layouts pass; every length, count and field is checked, so a slide always fits", () => {
  const ok = checkExplainDeck(GOOD);
  assert.ok(ok.ok, ok.ok ? "" : ok.problems.join(" | "));
  const bad = checkExplainDeck({
    slides: [
      { layout: "rule", kicker: "k", title: "x".repeat(61), points: ["only one"] },
      { layout: "table", kicker: "k", title: "t", head: ["a", "b"], rows: [["1"], ["1", "2"]] },
      { layout: "compare", kicker: "k", title: "t", cards: [{ heading: "h", lines: ["<b>x</b>"] }, { heading: "h", lines: ["*odd"] }], extra: 1 },
      { layout: "poster", kicker: "k", title: "t" },
    ],
  });
  assert.equal(bad.ok, false);
  const p = bad.ok ? "" : bad.problems.join(" | ");
  for (const re of [/slides\[0\]\.title: at most 60/, /slides\[0\]\.points: 2 to 6/, /slides\[1\]\.rows\[0\]: needs 2 cells/, /plain text only/, /stars.* in pairs/, /unknown field "extra"/, /slides\[3\]\.layout/]) assert.match(p, re);
  assert.equal(checkExplainDeck({ slides: [GOOD.slides[0]] }).ok, false, "at least 3 slides");
});

test("highlights: *stars* become highlighted runs; an odd star stays as text", () => {
  assert.deepEqual(richRuns("If it *rains*, we'*ll stay*."), [{ text: "If it ", hi: false }, { text: "rains", hi: true }, { text: ", we'", hi: false }, { text: "ll stay", hi: true }, { text: ".", hi: false }]);
  assert.deepEqual(richRuns("2 * 3"), [{ text: "2 * 3", hi: false }]);
});

test("the slides are asked for with the exercises in short; a deck with problems goes back once", async () => {
  const tooLong = structuredClone(GOOD);
  tooLong.slides[2].title = "x".repeat(80);
  const { llm, requests } = fakeLlm([JSON.stringify(tooLong), JSON.stringify(GOOD)]);
  const deck = await buildExplainDeck(llm, { level: "B1", studentLanguage: "Czech" }, SET);
  assert.equal(deck.slides.length, 4);
  assert.match(requests[0].messages[0].text, /Tab ".*" \(choose/);
  assert.match(requests[1].messages.at(-1)!.text, /title: at most 60/);
  assert.match(requests[0].system!, /\*stars\*/);
});
