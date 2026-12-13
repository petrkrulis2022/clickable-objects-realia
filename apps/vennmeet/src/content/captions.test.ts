import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CaptionIds,
  captionsPressedFrom,
  captionsStatus,
  cleanSpeaker,
  isCaptionsIcon,
  isNoiseLine,
  parseCaptions,
  type CaptionNode,
} from "./captions";

// Plain objects shaped like Meet's caption area: region > wrapper > blocks, each block [name, words], then UI.
function node(tag: string, opts: { own?: string; role?: string; self?: boolean } = {}, ...children: CaptionNode[]): CaptionNode {
  const own = opts.own ?? "";
  return { tag, role: opts.role ?? null, ownText: own, text: own + children.map((c) => c.text).join(""), selfMark: !!opts.self, children, ref: {} };
}
const div = (own: string, ...children: CaptionNode[]) => node("DIV", { own }, ...children);
const block = (name: string, words: string, opts: { self?: boolean } = {}) =>
  node("DIV", { self: opts.self }, div("", node("IMG"), node("SPAN", { own: name })), div(words));

test("speaker blocks are read in order: the name is the element right before the words", () => {
  const region = div("", div("", block("Jana Nováková", "Tell me about yourself."), block("You", "Sure. I studied economics."), block("Jana Nováková", "Why this job?")));
  assert.deepEqual(
    parseCaptions(region).map((b) => [b.speaker, b.self, b.text]),
    [
      ["Jana Nováková", false, "Tell me about yourself."],
      ["You", true, "Sure. I studied economics."],
      ["Jana Nováková", false, "Why this job?"],
    ],
  );
});

test("buttons, icon ligatures and 'jump to bottom' at the end of the area are not captions", () => {
  const region = div(
    "",
    div(
      "",
      block("Jana", "What would you do in your first month?"),
      node("BUTTON", {}, node("I", { own: "arrow_downward" }), node("SPAN", { own: "Jump to bottom" })),
      div("", node("I", { own: "arrow_downward" }), div("Jump to bottom")),
    ),
  );
  const blocks = parseCaptions(region);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].text, "What would you do in your first month?");
});

test("data-is-self marks your own captions in any language; 'You' / 'Vy' are the fallback", () => {
  const region = div("", block("Petr Krulis", "I led the migration.", { self: true }), block("Vy", "Ano, rozumím."), block("Jana", "Thanks."));
  assert.deepEqual(parseCaptions(region).map((b) => b.self), [true, true, false]);
});

test("an icon or a two-part name inside the name element doesn't change the speaker or make a block of its own", () => {
  const name = div("", node("SPAN", { own: "Jana" }), node("SPAN", { own: "(Presenter)" }), node("I", { own: "more_vert" }));
  const region = div("", node("DIV", {}, name, div("How do you handle conflict?")));
  const blocks = parseCaptions(region);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].speaker, "Jana (Presenter)");
  assert.equal(blocks[0].text, "How do you handle conflict?");
});

test("words split into parts stay one block", () => {
  const words = div("Tell me ", node("SPAN", { own: "about a time" }), node("SPAN", { own: " you failed." }));
  const region = div("", node("DIV", {}, div("", node("SPAN", { own: "Jana" })), words));
  const blocks = parseCaptions(region);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].text, "Tell me about a time you failed.");
});

test("an empty caption area has no blocks", () => {
  assert.deepEqual(parseCaptions(div("", div(""), node("BUTTON", {}, node("I", { own: "arrow_downward" })))), []);
});

test("UI noise: icon ligatures, jump to bottom, joining and leaving", () => {
  for (const s of ["arrow_downward", "closed_caption_off", "Jump to bottom", "Scroll to the bottom", "Jana joined", "Jana has left the meeting", "Jana se připojila", "Přejít na konec", "  "]) {
    assert.equal(isNoiseLine(s), true, s);
  }
  for (const s of ["Tell me about yourself.", "I left my last job because the team was dissolved and I wanted to grow.", "Jana Nováková"]) {
    assert.equal(isNoiseLine(s), false, s);
  }
  assert.equal(cleanSpeaker("Jana more_vert"), "Jana");
});

test("a block keeps its id while Meet corrects it, and keeps it when Meet re-renders the area", () => {
  const ids = new CaptionIds();
  const alive = new Set<object>();
  const isAlive = (r: object) => alive.has(r);
  const a = {};
  alive.add(a);
  const id = ids.idFor(a, "Jana", "What would", isAlive);
  assert.equal(ids.idFor(a, "Jana", "What would you do?", isAlive), id, "same element, corrected words");

  const b = {};
  alive.add(b);
  assert.notEqual(ids.idFor(b, "Jana", "What would you do?", isAlive), id, "the old element is still there: a different block");

  alive.delete(a);
  const c = {};
  alive.add(c);
  assert.equal(ids.idFor(c, "Jana", "What would you do? In your first month", isAlive), id, "re-rendered: same speaker, the words continue");
  const d = {};
  alive.add(d);
  assert.notEqual(ids.idFor(d, "Tomáš", "What would you do?", isAlive), id, "another speaker is another block");
});

test("the captions button is found by its icon and its state by aria-pressed", () => {
  assert.equal(isCaptionsIcon("closed_caption_off"), true);
  assert.equal(isCaptionsIcon(" translate_cc "), true);
  assert.equal(isCaptionsIcon("chat"), false);
  assert.equal(captionsPressedFrom([null, "false"]), "false");
  assert.equal(captionsPressedFrom([null]), null);
  assert.equal(captionsStatus("true", false), "on");
  assert.equal(captionsStatus("false", false), "off");
  assert.equal(captionsStatus(null, true), "on", "words in the caption area mean they're on");
  assert.equal(captionsStatus(null, false), null, "can't tell: don't touch them");
});
