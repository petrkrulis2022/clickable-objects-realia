// Paid plans, end to end, against a running relay (local `wrangler dev`) with a test webhook secret, paid plans
// switched on, and the master key set:
//   wrangler dev --port 8787 --var PADDLE_WEBHOOK_SECRET:e2esecret --var BILLING_ENFORCED:1 --var UPLOAD_KEY:e2ekey
//   node test/e2e-billing.mjs http://localhost:8787 e2esecret e2ekey
// Nothing here talks to Paddle: the notifications are signed locally, exactly as Paddle signs them.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createRequire } from "node:module";
const WebSocket = createRequire(import.meta.url)("ws");

const [base = "http://localhost:8787", secret = "e2esecret", master = "e2ekey"] = process.argv.slice(2);
const wsBase = base.replace(/^http/, "ws");
let passed = 0;
const results = [];
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    results.push(`  ok    ${name}`);
  } catch (err) {
    results.push(`  FAIL  ${name}\n        ${err instanceof Error ? err.message : String(err)}`);
  }
}

const rand = () => Math.random().toString(36).slice(2, 12).padEnd(10, "0");
const sub = "sub_" + rand() + rand();
const txn = "txn_" + rand() + rand();
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();

function signed(body, ts = Math.floor(Date.now() / 1000)) {
  const h1 = createHmac("sha256", secret).update(`${ts}:${body}`).digest("hex");
  return { "paddle-signature": `ts=${ts};h1=${h1}`, "content-type": "application/json" };
}
const notify = (event, headers) => {
  const body = JSON.stringify(event);
  return fetch(`${base}/billing/paddle`, { method: "POST", headers: headers ?? signed(body), body });
};
const subscription = (status, over = {}) => ({
  id: sub, status, customer_id: "ctm_" + rand(), current_billing_period: { starts_at: iso(now), ends_at: iso(now + 14 * 86400e3) },
  next_billed_at: iso(now + 14 * 86400e3), scheduled_change: null, items: [{ price: { id: "pri_test" } }], ...over,
});
const claim = (origin = "https://vennmeet.dev") =>
  fetch(`${base}/billing/claim`, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ transaction_id: txn }) });

/** Opens a socket and resolves with how it ended: "open" if it stayed open, or the close code. */
function tryOpen(path) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`${wsBase}${path}`, { origin: "https://meet.google.com" });
    let opened = false;
    ws.on("open", () => { opened = true; setTimeout(() => { ws.close(); resolve("open"); }, 700); });
    ws.on("close", (code) => { if (!opened) resolve(code); else resolve(code === 4402 ? 4402 : "open"); });
    ws.on("error", () => resolve("error"));
  });
}

let key;

await check("an unsigned or wrongly signed notification is refused", async () => {
  const body = JSON.stringify({ event_type: "subscription.created", occurred_at: iso(now), data: subscription("trialing") });
  assert.equal((await fetch(`${base}/billing/paddle`, { method: "POST", headers: { "content-type": "application/json" }, body })).status, 401);
  const bad = signed(body);
  bad["paddle-signature"] = bad["paddle-signature"].replace(/h1=./, "h1=0");
  assert.equal((await fetch(`${base}/billing/paddle`, { method: "POST", headers: bad, body })).status, 401);
});

await check("the thank-you page waits until Paddle's notification has arrived", async () => {
  const res = await claim();
  assert.equal(res.status, 202);
});

await check("a signed sign-up makes a key; the website gets it once, any other page never", async () => {
  const res = await notify({ event_type: "subscription.created", occurred_at: iso(now), data: subscription("trialing", { transaction_id: txn }) });
  assert.equal(res.status, 200);
  assert.equal((await claim("https://evil.example")).status, 403);
  const first = await claim();
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("access-control-allow-origin"), "https://vennmeet.dev");
  key = (await first.json()).key;
  assert.match(key, /^vmk_/);
  assert.equal((await claim()).status, 410, "only once");
});

await check("the extension sees the trial and its end date", async () => {
  const res = await fetch(`${base}/billing/status`, { headers: { "x-upload-key": key } });
  assert.equal(res.status, 200);
  const s = await res.json();
  assert.equal(s.plan, "paid");
  assert.equal(s.status, "trialing");
  assert.equal(s.ok, true);
  assert.equal((await fetch(`${base}/billing/status`, { headers: { "x-upload-key": "vmk_nope" } })).status, 404);
});

await check("with paid plans on: creating a room needs a working key; joining never does", async () => {
  assert.equal(await tryOpen("/shared/new"), 4402, "no key");
  assert.equal(await tryOpen("/shared/new?k=vmk_nope"), 4402, "not a key");
  assert.equal(await tryOpen(`/shared/new?k=${key}`), "open", "trial key");
  assert.equal(await tryOpen(`/room/new?k=${key}`), "open", "trial key, lesson");
  assert.equal(await tryOpen("/room/new"), 4402, "no key, lesson");
  assert.equal(await tryOpen(`/shared/new?k=${master}`), "open", "master key");
});

await check("a cancellation that has taken effect stops the key", async () => {
  const res = await notify({ event_type: "subscription.canceled", occurred_at: iso(Date.now()), data: subscription("canceled") });
  assert.equal(res.status, 200);
  const s = await (await fetch(`${base}/billing/status`, { headers: { "x-upload-key": key } })).json();
  assert.equal(s.ok, false);
  assert.equal(await tryOpen(`/shared/new?k=${key}`), 4402);
});

await check("support can reissue a key (master key only)", async () => {
  const body = JSON.stringify({ subscription_id: sub });
  assert.equal((await fetch(`${base}/admin/billing/reissue`, { method: "POST", headers: { "content-type": "application/json", "x-upload-key": key }, body })).status, 401);
  const res = await fetch(`${base}/admin/billing/reissue`, { method: "POST", headers: { "content-type": "application/json", "x-upload-key": master }, body });
  assert.equal(res.status, 201);
  const fresh = (await res.json()).key;
  assert.ok(fresh && fresh !== key);
  assert.equal((await fetch(`${base}/billing/status`, { headers: { "x-upload-key": key } })).status, 404, "the old key is gone");
});

console.log(results.join("\n"));
console.log(passed === results.length ? `\nBilling checks passed (${passed}).` : `\n${results.length - passed} of ${results.length} failed.`);
process.exit(passed === results.length ? 0 : 1);
