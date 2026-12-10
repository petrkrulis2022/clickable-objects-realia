import { test } from "node:test";
import assert from "node:assert/strict";
import { callForPath, CALL_TTL_MS, freshPendingCode, isMeetCallPath, looksLikeCode, normalizeCode, PENDING_TTL_MS, roomTypeOf, withCall, type CallRecord } from "./call";

test("the code alone says which kind of room it is, so a guest is never asked", () => {
  assert.equal(roomTypeOf("LABC23"), "lesson");
  assert.equal(roomTypeOf("ABC234"), "shared");
  assert.equal(roomTypeOf(normalizeCode(" lab-c23 ")), "lesson");
});

test("a code is six characters from the alphabet people can read out", () => {
  assert.ok(looksLikeCode("LABC23"));
  assert.ok(!looksLikeCode("LABC2"));
  assert.ok(!looksLikeCode("LABC20"), "0 is not in the alphabet");
  assert.ok(!looksLikeCode("labc23"), "codes are compared in upper case; normalise first");
});

test("only a call's own address counts as a call, not Meet's home page", () => {
  assert.ok(isMeetCallPath("/abc-defg-hij"));
  assert.ok(!isMeetCallPath("/"));
  assert.ok(!isMeetCallPath("/landing"));
  assert.ok(!isMeetCallPath("/new"));
});

const rec = (at: number): CallRecord => ({ kind: "lesson", code: "LABC23", role: "host", hostKey: "k", at });

test("a reload of the same call rejoins its room; an old record doesn't", () => {
  const now = 1_000_000_000;
  const calls = withCall(undefined, "/abc-defg-hij", rec(now), now);
  assert.equal(callForPath(calls, "/abc-defg-hij", now + 1000)?.code, "LABC23");
  assert.equal(callForPath(calls, "/xyz-defg-hij", now), null, "another call is not in this room");
  assert.equal(callForPath(calls, "/abc-defg-hij", now + CALL_TTL_MS + 1), null);
});

test("leaving removes the call, and stale calls are dropped whenever the map is written", () => {
  const now = 1_000_000_000;
  let calls = withCall(undefined, "/old-defg-hij", rec(now - CALL_TTL_MS - 1), now - CALL_TTL_MS - 1);
  calls = withCall(calls, "/abc-defg-hij", rec(now), now);
  assert.deepEqual(Object.keys(calls), ["/abc-defg-hij"]);
  assert.deepEqual(withCall(calls, "/abc-defg-hij", null, now), {});
});

test("a code typed on the welcome page is used only while fresh", () => {
  const now = 1_000_000_000;
  assert.equal(freshPendingCode({ code: "ABC234", at: now }, now + 1000), "ABC234");
  assert.equal(freshPendingCode({ code: "ABC234", at: now }, now + PENDING_TTL_MS + 1), null);
  assert.equal(freshPendingCode({ code: "nonsense", at: now }, now), null);
  assert.equal(freshPendingCode(undefined, now), null);
});
