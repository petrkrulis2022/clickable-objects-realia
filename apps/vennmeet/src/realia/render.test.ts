import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadValidPack, noteSegments, resolveItem, FLAG_CHECK } from "@realia/shared";
import { fillTextObject, renderNotes, type DocLike } from "./render";

// A stand-in for `document`, enough for the renderers: elements with a class, text and children.
interface FakeNode {
  tag: string;
  className: string;
  textContent: string;
  children: FakeNode[];
  appendChild(n: FakeNode): FakeNode;
}
function node(tag: string, text = ""): FakeNode {
  return {
    tag,
    className: "",
    textContent: text,
    children: [],
    appendChild(n) {
      this.children.push(n);
      return n;
    },
  };
}
const doc = { createElement: (t: string) => node(t), createTextNode: (t: string) => node("#text", t) } as unknown as DocLike;
const flat = (n: FakeNode): FakeNode[] => [n, ...n.children.flatMap(flat)];
const textOf = (n: FakeNode): string => (n.children.length ? n.children.map(textOf).join("") : n.textContent);

const lesson = () =>
  loadValidPack(JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "..", "realia-relay", "packs", "conditionals-1-dec.json"), "utf8")));

test("the notes renderer draws every spoken part blue and every answer amber, for the whole 1 December lesson", () => {
  let checked = 0;
  for (const item of lesson().items) {
    for (const card of item.notes ?? []) {
      const box = renderNotes(doc, [card]) as unknown as FakeNode;
      const lines = flat(box).filter((n) => n.className === "co-note-line");
      assert.equal(lines.length, card.lines.length);
      noteSegments(card).forEach((segs, i) => {
        assert.equal(textOf(lines[i]), card.lines[i], "no text lost or added");
        const say = flat(lines[i]).filter((n) => n.className === "co-say").map((n) => n.textContent);
        const answer = flat(lines[i]).filter((n) => n.className === "co-answer").map((n) => n.textContent);
        assert.deepEqual(say, segs.filter((s) => s.spoken).map((s) => s.text));
        assert.deepEqual(answer, segs.filter((s) => s.answer).map((s) => s.text));
        checked++;
      });
    }
  }
  assert.ok(checked > 200);
});

test("a ⚑ marker is drawn apart from the answer, so she sees what is still to check", () => {
  const box = renderNotes(doc, [{ title: "k", lines: [`1. → had left ${FLAG_CHECK}`] }]) as unknown as FakeNode;
  assert.deepEqual(flat(box).filter((n) => n.className === "co-flag").map((n) => n.textContent), [FLAG_CHECK]);
  assert.deepEqual(flat(box).filter((n) => n.className === "co-answer").map((n) => n.textContent), ["→ had left "]);
});

test("slide text is drawn plain — a line with ___ stays a line, and nothing becomes a gap mark", () => {
  const pack = lesson();
  const i = pack.items.findIndex((it) => it.kind === "slide" && it.slide!.lines.some((l) => l.includes("___")));
  for (const obj of resolveItem(pack, i).objects) {
    const el = node("div");
    fillTextObject(doc, el as unknown as HTMLElement, obj);
    assert.equal(textOf(el), obj.label);
    assert.ok(!flat(el).some((n) => n.className === "co-gap-mark"));
  }
});
