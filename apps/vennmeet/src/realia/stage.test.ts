import { test } from "node:test";
import assert from "node:assert/strict";
import { STAGE_ASPECT } from "./design";
import { computeStage, MIN_CONTENT_SCALE, MIN_STAGE_W_PX, placeCustomStage, readCustomStage, STAGE_BAR_SPACE_PX } from "./stage";

test("a hand-placed stage keeps 16:9, and its content scale starts at 1", () => {
  const def = computeStage(1600, 900);
  const p = placeCustomStage({ x: def.x, y: def.y, w: def.w, refW: def.w }, 1600, 900);
  assert.equal(p.k, 1);
  assert.ok(Math.abs(p.w / p.h - STAGE_ASPECT) < 1e-9);
  assert.deepEqual([p.x, p.y, p.w], [def.x, def.y, def.w]);
});

test("resizing scales the content with the stage", () => {
  const p = placeCustomStage({ x: 100, y: 100, w: 450, refW: 600 }, 1600, 900);
  assert.equal(p.w, 450);
  assert.equal(p.k, 0.75);
  assert.equal(placeCustomStage({ x: 100, y: 100, w: 1200, refW: 600 }, 1600, 900).k, 2);
});

test("it can't be shrunk below the readable minimum, or grown past the screen", () => {
  // A small first stage: the pixel floor holds.
  assert.equal(placeCustomStage({ x: 100, y: 100, w: 50, refW: 500 }, 1600, 900).w, MIN_STAGE_W_PX);
  // A big first stage (a big monitor): the text may shrink only so far.
  const p = placeCustomStage({ x: 100, y: 100, w: 50, refW: 900 }, 1600, 900);
  assert.equal(p.w, 900 * MIN_CONTENT_SCALE);
  assert.equal(p.k, MIN_CONTENT_SCALE);
  const big = placeCustomStage({ x: 0, y: 0, w: 5000, refW: 800 }, 1600, 900);
  assert.ok(big.w <= 1600 && big.y + big.h <= 900 && big.y >= STAGE_BAR_SPACE_PX);
});

test("it can't be dragged off screen, and its bar always stays reachable", () => {
  const off = placeCustomStage({ x: -500, y: -500, w: 600, refW: 600 }, 1600, 900);
  assert.ok(off.x >= 0 && off.y >= STAGE_BAR_SPACE_PX);
  const far = placeCustomStage({ x: 5000, y: 5000, w: 600, refW: 600 }, 1600, 900);
  assert.ok(far.x + far.w <= 1600 && far.y + far.h <= 900);
});

test("a tiny window still gets a whole stage, never a negative one", () => {
  const p = placeCustomStage({ x: 0, y: 0, w: 600, refW: 600 }, 300, 200);
  assert.ok(p.w > 0 && p.w <= 300 && p.y + p.h <= 200);
});

test("only a real stored placement is read back", () => {
  assert.deepEqual(readCustomStage({ x: 1, y: 2, w: 500, refW: 800 }), { x: 1, y: 2, w: 500, refW: 800 });
  for (const bad of [null, undefined, 3, "x", { x: 1, y: 2, w: 500 }, { x: 1, y: 2, w: 0, refW: 800 }, { x: NaN, y: 2, w: 500, refW: 800 }]) {
    assert.equal(readCustomStage(bad), null);
  }
});
