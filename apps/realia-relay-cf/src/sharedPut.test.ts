// The shared layer's put, as the Cloudflare relay runs it (the room logic lives in ../../vennmeet-relay/src/rooms).
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyPut, createRoom, stagePos, type Room } from "../../vennmeet-relay/src/rooms";

const room = (): Room => createRoom("ABC234");

test("a new card keeps the place it arrives with", () => {
  const r = room();
  applyPut(r, { id: "a", kind: "note", title: "Note", text: "Budget approved", pos: { x: 0.36, y: 0.04 } });
  assert.deepEqual(r.cards.a.pos, { x: 0.36, y: 0.04 });
});

test("a card already in the room keeps its own place when it is put again", () => {
  const r = room();
  applyPut(r, { id: "a", kind: "note", title: "Note", text: "v1", pos: { x: 0.36, y: 0.04 } });
  applyPut(r, { id: "a", kind: "note", title: "Note", text: "v2", pos: { x: 0.9, y: 0.9 } });
  assert.deepEqual(r.cards.a.pos, { x: 0.36, y: 0.04 });
  assert.equal((r.cards.a as { text: string }).text, "v2");
});

test("no place, or a broken one, means no place; numbers are kept on the stage", () => {
  const r = room();
  applyPut(r, { id: "a", kind: "note", title: "Note", text: "x" });
  assert.equal(r.cards.a.pos, undefined);
  applyPut(r, { id: "b", kind: "note", title: "Note", text: "x", pos: { x: "1", y: 0 } as never });
  assert.equal(r.cards.b.pos, undefined);
  assert.deepEqual(stagePos({ x: -3, y: 7 }), { x: 0, y: 0.95 });
  assert.equal(stagePos({ x: NaN, y: 0 }), undefined);
  assert.equal(stagePos(null), undefined);
});

test("a put can't claim a pin or a hold for itself", () => {
  const r = room();
  applyPut(r, { id: "a", kind: "note", title: "Note", text: "x", pinnedBy: "Eve", heldBy: "Eve" } as never);
  assert.equal(r.cards.a.pinnedBy, undefined);
  assert.equal(r.cards.a.heldBy, null);
});
