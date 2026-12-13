import { test } from "node:test";
import assert from "node:assert/strict";
import { accessUntil, applyEvent, claimKey, dropOldClaims, parseSignature, reissueKey, signForTest, subscriptionOfKey, verifySignature, type PaddleEvent } from "./billing";
import { createTeacherKey, isTeacherKey, keyAccess } from "./teacherKeys";

/** Just enough of R2 for these tests. */
function fakeBucket() {
  const store = new Map<string, { body: string; customMetadata: Record<string, string>; uploaded: Date }>();
  const obj = (key: string) => {
    const o = store.get(key)!;
    return { key, uploaded: o.uploaded, customMetadata: o.customMetadata, text: async () => o.body, json: async () => JSON.parse(o.body) };
  };
  return {
    store,
    async put(key: string, value: string, opts?: { customMetadata?: Record<string, string> }) { store.set(key, { body: String(value), customMetadata: opts?.customMetadata ?? {}, uploaded: new Date() }); },
    async get(key: string) { return store.has(key) ? obj(key) : null; },
    async head(key: string) { return store.has(key) ? obj(key) : null; },
    async delete(keys: string | string[]) { for (const k of Array.isArray(keys) ? keys : [keys]) store.delete(k); },
    async list({ prefix }: { prefix: string }) { return { objects: [...store.keys()].filter((k) => k.startsWith(prefix)).map(obj), truncated: false }; },
  } as unknown as R2Bucket & { store: Map<string, unknown> };
}

const T0 = "2027-01-10T10:00:00.000Z";
const TRIAL_END = "2027-01-24T10:00:00.000Z";
const sub = (over: Record<string, unknown> = {}) => ({
  id: "sub_01abc", status: "trialing", customer_id: "ctm_01xyz", transaction_id: "txn_01checkout0001",
  current_billing_period: { starts_at: T0, ends_at: TRIAL_END }, next_billed_at: TRIAL_END, scheduled_change: null,
  items: [{ price: { id: "pri_monthly" } }], ...over,
});
const ev = (type: string, data: Record<string, unknown>, occurred_at = T0): PaddleEvent => ({ event_type: type, occurred_at, data });

test("a signature is accepted only for this body, this secret, and only for a few minutes", async () => {
  const body = JSON.stringify({ event_type: "subscription.created" });
  const header = await signForTest(body, "pdl_ntfset_secret", 1_800_000_000);
  assert.equal(await verifySignature(header, body, "pdl_ntfset_secret", 1_800_000_010), true);
  assert.equal(await verifySignature(header, body + " ", "pdl_ntfset_secret", 1_800_000_010), false, "changed body");
  assert.equal(await verifySignature(header, body, "another", 1_800_000_010), false, "wrong secret");
  assert.equal(await verifySignature(header, body, "pdl_ntfset_secret", 1_800_000_000 + 301), false, "too old");
  assert.equal(await verifySignature(null, body, "pdl_ntfset_secret", 1_800_000_010), false);
  assert.equal(await verifySignature(header, body, "", 1_800_000_010), false, "no secret configured");
  // During a secret rotation Paddle sends two h1 values; either may match.
  const rotated = header.replace("h1=", "h1=deadbeef;h1=");
  assert.equal(await verifySignature(rotated, body, "pdl_ntfset_secret", 1_800_000_010), true);
  assert.deepEqual(parseSignature("ts=5;h1=AB"), { ts: 5, h1: ["ab"] });
  assert.equal(parseSignature("h1=ab"), null);
});

test("until when a subscription lets its teacher in", () => {
  assert.equal(accessUntil(sub() as never, T0), TRIAL_END, "trial: to the end of the trial");
  assert.equal(accessUntil(sub({ status: "active", current_billing_period: { starts_at: TRIAL_END, ends_at: "2027-02-24T10:00:00.000Z" } }) as never, T0), "2027-02-24T10:00:00.000Z");
  const cancelSoon = sub({ status: "active", scheduled_change: { action: "cancel", effective_at: "2027-01-20T10:00:00.000Z" } });
  assert.equal(accessUntil(cancelSoon as never, T0), "2027-01-20T10:00:00.000Z", "a cancellation inside the period ends it there");
  assert.equal(accessUntil(sub({ status: "past_due" }) as never, T0), "2027-01-27T10:00:00.000Z", "three days' grace");
  assert.equal(accessUntil(sub({ status: "canceled" }) as never, "2027-03-01T00:00:00.000Z"), "2027-03-01T00:00:00.000Z");
  assert.equal(accessUntil(sub({ status: "paused" }) as never, "2027-03-01T00:00:00.000Z"), "2027-03-01T00:00:00.000Z");
});

test("a new subscription gets a key, shown once on the thank-you page, that works until the trial ends", async () => {
  const b = fakeBucket();
  assert.deepEqual(await claimKey(b, "txn_01checkout0001"), { pending: true }, "before Paddle's notification arrives");
  assert.equal(await applyEvent(b, ev("subscription.created", sub())), "created");
  const first = await claimKey(b, "txn_01checkout0001");
  assert.ok("key" in first && first.key.startsWith("vmk_"));
  const key = (first as { key: string }).key;
  assert.deepEqual(await claimKey(b, "txn_01checkout0001"), { gone: true }, "only once");
  assert.deepEqual(await keyAccess(b, key, new Date("2027-01-15T00:00:00Z")), { plan: "paid", until: TRIAL_END, status: "trialing", ok: true });
  assert.equal((await keyAccess(b, key, new Date("2027-01-25T00:00:00Z")))?.ok, false, "after the trial, without a payment");
  assert.deepEqual(await subscriptionOfKey(b, key), { subId: "sub_01abc", customerId: "ctm_01xyz" });
  // Nothing personal is kept: no email, name or card anywhere.
  assert.ok(![...b.store.values()].some((v) => JSON.stringify(v).includes("@")));
});

test("a payment moves the end date; a cancellation ends it; old or repeated notifications change nothing", async () => {
  const b = fakeBucket();
  await applyEvent(b, ev("subscription.created", sub()));
  const key = ((await claimKey(b, "txn_01checkout0001")) as { key: string }).key;
  const paid = sub({ status: "active", current_billing_period: { starts_at: TRIAL_END, ends_at: "2027-02-24T10:00:00.000Z" } });
  assert.equal(await applyEvent(b, ev("subscription.updated", paid, "2027-01-24T10:00:05.000Z")), "updated");
  assert.equal((await keyAccess(b, key))?.until, "2027-02-24T10:00:00.000Z");
  // An older notification arriving late is ignored.
  assert.equal(await applyEvent(b, ev("subscription.updated", sub(), "2027-01-11T00:00:00.000Z")), "stale");
  assert.equal((await keyAccess(b, key))?.until, "2027-02-24T10:00:00.000Z");
  // The same one twice: same result.
  assert.equal(await applyEvent(b, ev("subscription.updated", paid, "2027-01-24T10:00:05.000Z")), "updated");
  assert.equal((await keyAccess(b, key))?.until, "2027-02-24T10:00:00.000Z");
  // Canceled at the end: the key stops then.
  assert.equal(await applyEvent(b, ev("subscription.canceled", sub({ status: "canceled" }), "2027-02-24T10:00:00.000Z")), "updated");
  assert.equal((await keyAccess(b, key, new Date("2027-02-24T10:00:01.000Z")))?.ok, false);
  assert.equal((await keyAccess(b, key))?.status, "canceled");
});

test("the thank-you page also finds the key when the checkout is linked by transaction.completed", async () => {
  const b = fakeBucket();
  await applyEvent(b, ev("subscription.created", sub({ transaction_id: undefined })));
  assert.deepEqual(await claimKey(b, "txn_01checkout0002"), { pending: true });
  assert.equal(await applyEvent(b, ev("transaction.completed", { id: "txn_01checkout0002", subscription_id: "sub_01abc" })), "linked");
  assert.ok("key" in (await claimKey(b, "txn_01checkout0002")));
  assert.deepEqual(await claimKey(b, "not-a-txn"), { gone: true });
  assert.equal(await applyEvent(b, ev("transaction.completed", { id: "txn_01other00000001", subscription_id: null })), "ignored");
  assert.equal(await applyEvent(b, ev("customer.created", { id: "ctm_1" })), "ignored");
});

test("renewals and card updates are not linked: only the checkout's own transaction leads to the key", async () => {
  const b = fakeBucket();
  await applyEvent(b, ev("subscription.created", sub({ transaction_id: undefined })));
  assert.equal(await applyEvent(b, ev("transaction.completed", { id: "txn_01renewal00001", subscription_id: "sub_01abc", origin: "subscription_recurring" })), "ignored");
  assert.equal(await applyEvent(b, ev("transaction.completed", { id: "txn_01cardchange01", subscription_id: "sub_01abc", origin: "subscription_payment_method_change" })), "ignored");
  assert.deepEqual(await claimKey(b, "txn_01renewal00001"), { pending: true });
  assert.equal(await applyEvent(b, ev("transaction.completed", { id: "txn_01checkout0004", subscription_id: "sub_01abc", origin: "web" })), "linked");
  assert.ok("key" in (await claimKey(b, "txn_01checkout0004")));
});

test("a missed subscription.created doesn't lose the teacher: the next notification makes the key", async () => {
  const b = fakeBucket();
  assert.equal(await applyEvent(b, ev("subscription.activated", sub({ status: "active", transaction_id: undefined }))), "created");
  assert.equal(await applyEvent(b, ev("transaction.completed", { id: "txn_01checkout0003", subscription_id: "sub_01abc" })), "linked");
  assert.ok("key" in (await claimKey(b, "txn_01checkout0003")));
});

test("support can reissue a lost key: the old one stops, the new one carries the same end date", async () => {
  const b = fakeBucket();
  await applyEvent(b, ev("subscription.created", sub()));
  const old = ((await claimKey(b, "txn_01checkout0001")) as { key: string }).key;
  const fresh = await reissueKey(b, "sub_01abc", new Date("2027-01-12T00:00:00Z"));
  assert.ok(fresh && fresh !== old);
  assert.equal(await keyAccess(b, old), null);
  assert.equal((await keyAccess(b, fresh!, new Date("2027-01-15T00:00:00Z")))?.until, TRIAL_END);
  assert.equal(await reissueKey(b, "sub_unknown"), null);
});

test("unclaimed keys are dropped after 30 days; pilot keys never run out", async () => {
  const b = fakeBucket();
  await applyEvent(b, ev("subscription.created", sub()), new Date("2027-01-10T10:00:00Z"));
  assert.equal(await dropOldClaims(b, new Date("2027-01-20T00:00:00Z")), 0);
  assert.equal(await dropOldClaims(b, new Date("2027-02-15T00:00:00Z")), 1);
  assert.deepEqual(await claimKey(b, "txn_01checkout0001"), { gone: true });
  const pilotKey = (await createTeacherKey(b, "eva"))!;
  assert.deepEqual(await keyAccess(b, pilotKey, new Date("2099-01-01T00:00:00Z")), { plan: "pilot", ok: true });
  assert.equal(await isTeacherKey(b, pilotKey), true);
  assert.equal(await isTeacherKey(b, "vmk_not_issued"), false);
});
