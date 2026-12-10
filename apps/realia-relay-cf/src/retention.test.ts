import { test } from "node:test";
import assert from "node:assert/strict";
import { expiredKeys, groupOf, lessonMarker, reportMarker } from "./retention";

const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2027-12-10T03:17:00Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * DAY);
const obj = (key: string, age: number) => ({ key, uploaded: daysAgo(age) });

test("every object of a lesson or a report belongs to it, and nothing else is touched by the rule", () => {
  assert.equal(groupOf("packs/my-lesson.json"), "lesson:my-lesson");
  assert.equal(groupOf("packs/my-lesson/audio/cat-normal.mp3"), "lesson:my-lesson");
  assert.equal(groupOf("packs/my-lesson/plan.md"), "lesson:my-lesson");
  assert.equal(groupOf("tokens/my-lesson"), "lesson:my-lesson");
  assert.equal(groupOf(lessonMarker("my-lesson")), "lesson:my-lesson");
  assert.equal(groupOf("reports/LABC23.html"), "report:LABC23");
  assert.equal(groupOf("reports/LABC23.seed.json"), "report:LABC23");
  assert.equal(groupOf("reports/LABC23.token"), "report:LABC23");
  assert.equal(groupOf(reportMarker("LABC23")), "report:LABC23");
  assert.equal(groupOf("something/else"), null);
});

test("a lesson untouched for 12 months is deleted whole; one touched within them is kept whole", () => {
  const objects = [
    obj("packs/old.json", 400), obj("packs/old/audio/a-normal.mp3", 400), obj("packs/old/plan.md", 400), obj("tokens/old", 400),
    obj("packs/played.json", 500), obj("tokens/played", 500), obj(lessonMarker("played"), 30), // saved long ago, played last month
  ];
  const { keys, lessons, reports } = expiredKeys(objects, now, 365);
  assert.deepEqual(keys.sort(), ["packs/old.json", "packs/old/audio/a-normal.mp3", "packs/old/plan.md", "tokens/old"]);
  assert.equal(lessons, 1);
  assert.equal(reports, 0);
});

test("a report is deleted 12 months after it was written or last viewed", () => {
  const objects = [
    obj("reports/LOLD22.html", 366), obj("reports/LOLD22.seed.json", 366), obj("reports/LOLD22.token", 366),
    obj("reports/LSEEN2.html", 700), obj("reports/LSEEN2.seed.json", 700), obj("reports/LSEEN2.token", 700), obj(reportMarker("LSEEN2"), 10),
    obj("reports/LNEW22.html", 5), obj("reports/LNEW22.seed.json", 5), obj("reports/LNEW22.token", 5),
  ];
  const { keys, reports } = expiredKeys(objects, now, 365);
  assert.deepEqual(keys.sort(), ["reports/LOLD22.html", "reports/LOLD22.seed.json", "reports/LOLD22.token"]);
  assert.equal(reports, 1);
});

test("exactly at the limit is kept; a day over is not", () => {
  assert.deepEqual(expiredKeys([obj("reports/LEDGE2.html", 365)], now, 365).keys, []);
  assert.deepEqual(expiredKeys([obj("reports/LEDGE2.html", 366)], now, 365).keys, ["reports/LEDGE2.html"]);
});
