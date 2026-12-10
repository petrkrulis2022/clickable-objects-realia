import { test } from "node:test";
import assert from "node:assert/strict";
import { isLessonCode, LESSON_CODE_RE, newHostKey, newLessonCode, normalizeCode } from "./codes";

test("a lesson code is L and five unambiguous characters, and says it is a lesson", () => {
  for (let i = 0; i < 200; i++) {
    const code = newLessonCode();
    assert.match(code, LESSON_CODE_RE);
    assert.ok(!/[01IO]/.test(code), code);
    assert.ok(isLessonCode(code));
  }
  assert.equal(isLessonCode("ABC234"), false, "a shared-layer code is not a lesson code");
});

test("a typed code is cleaned up the way people type it", () => {
  assert.equal(normalizeCode(" lab-c23 "), "LABC23");
  assert.equal(normalizeCode("l ab c23"), "LABC23");
});

test("host keys are long and different every time", () => {
  const keys = new Set(Array.from({ length: 50 }, newHostKey));
  assert.equal(keys.size, 50);
  for (const k of keys) assert.equal(k.length, 24);
});
