import { test } from "node:test";
import assert from "node:assert/strict";
import { formatClock, formatPlanned, isOverrun, rowProgress } from "./planStrip";

const min = 60 * 1000;

test("a stage turns amber only after running more than two minutes past its plan", () => {
  assert.equal(isOverrun(5 * min, 5), false);
  assert.equal(isOverrun(7 * min, 5), false, "exactly two minutes over is still fine");
  assert.equal(isOverrun(7 * min + 1000, 5), true);
});

test("a stage with no estimate shows no time and never turns amber", () => {
  assert.equal(formatPlanned(undefined), "");
  assert.equal(isOverrun(120 * min, undefined), false);
  assert.equal(formatPlanned(2.5), "2.5 min");
});

test("clock and progress", () => {
  assert.equal(formatClock(0), "00:00");
  assert.equal(formatClock(65_400), "01:05");
  assert.equal(formatClock(125 * min), "125:00");
  const visited = new Set([0, 2]);
  assert.deepEqual([0, 1, 2, 3].map((i) => rowProgress(i, 2, visited)), ["done", "upcoming", "current", "upcoming"]);
});
