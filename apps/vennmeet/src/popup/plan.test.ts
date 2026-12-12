import { test } from "node:test";
import assert from "node:assert/strict";
import { planLine } from "./plan";

const now = new Date("2027-01-15T12:00:00Z");

test("a trial counts its days down, never below one while it lasts", () => {
  assert.deepEqual(planLine({ plan: "paid", status: "trialing", until: "2027-01-24T10:00:00Z", ok: true }, now), { text: "Free trial: 9 days left.", manage: true, renew: false });
  assert.equal(planLine({ plan: "paid", status: "trialing", until: "2027-01-15T13:00:00Z", ok: true }, now).text, "Free trial: 1 day left.");
});

test("an active plan shows until when; a failed payment points to the card", () => {
  assert.deepEqual(planLine({ plan: "paid", status: "active", until: "2027-02-24T10:00:00Z", ok: true }, now), { text: "Plan active until 24 Feb 2027.", manage: true, renew: false });
  assert.equal(planLine({ plan: "paid", status: "past_due", until: "2027-01-27T10:00:00Z", ok: true }, now).manage, true);
});

test("an ended plan, an unknown key and a pilot key", () => {
  assert.deepEqual(planLine({ plan: "paid", status: "canceled", until: "2027-01-10T00:00:00Z", ok: false }, now), { text: "Your plan has ended. Start again at vennmeet.dev.", manage: false, renew: true });
  assert.equal(planLine(null, now).renew, true);
  assert.deepEqual(planLine({ plan: "pilot", ok: true }, now), { text: "Pilot key. Thank you for trying VennMeet.", manage: false, renew: false });
});
