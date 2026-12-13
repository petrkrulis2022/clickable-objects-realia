// Paid plans through Paddle, the merchant of record: Paddle sells the plan, takes the card, handles VAT and
// sends us a signed notification for every change. The relay only keeps what it needs to let a teacher in:
//
//   keys/<sha256 of key>    the teacher's key (src/teacherKeys.ts), with the subscription and the time it runs to
//   subs/<subscription id>  which key belongs to the subscription, its status, until when, the Paddle customer
//   txns/<transaction id>   the checkout transaction that started a subscription -> the subscription
//   claims/<subscription>   a new key, waiting to be shown once on the thank-you page, then deleted
//
// No name, email, card or address is stored here: Paddle has those. The privacy page says this; change both together.

import { fingerprint, newKey } from "./teacherKeys";

const KEYS = "keys/";
const SUBS = "subs/";
const TXNS = "txns/";
const CLAIMS = "claims/";

/** After a failed renewal Paddle retries the card for a while; the teacher keeps access this long past the period. */
export const PAST_DUE_GRACE_DAYS = 3;
/** A notification older than this (by its signed timestamp) is refused, so a captured one can't be replayed later. */
export const SIGNATURE_TOLERANCE_SECONDS = 300;
const DAY_MS = 24 * 60 * 60 * 1000;

// ---------- the signature on every notification ----------

/** "ts=1671552777;h1=abc…" (h1 may appear more than once while a secret is being rotated). */
export function parseSignature(header: string | null): { ts: number; h1: string[] } | null {
  if (!header) return null;
  let ts = NaN;
  const h1: string[] = [];
  for (const part of header.split(";")) {
    const [k, v] = part.split("=", 2).map((s) => s?.trim());
    if (k === "ts") ts = Number(v);
    else if (k === "h1" && v) h1.push(v.toLowerCase());
  }
  return Number.isFinite(ts) && h1.length ? { ts, h1 } : null;
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
}

function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** True if Paddle signed exactly this body with our secret, recently. The body must be the raw text, unparsed. */
export async function verifySignature(header: string | null, rawBody: string, secret: string, nowSeconds: number): Promise<boolean> {
  const sig = parseSignature(header);
  if (!sig || !secret) return false;
  if (Math.abs(nowSeconds - sig.ts) > SIGNATURE_TOLERANCE_SECONDS) return false;
  const expected = await hmacHex(secret, `${sig.ts}:${rawBody}`);
  return sig.h1.some((h) => sameHex(h, expected));
}

/** For tests and local tools: the header Paddle would send for this body. */
export async function signForTest(rawBody: string, secret: string, ts: number): Promise<string> {
  return `ts=${ts};h1=${await hmacHex(secret, `${ts}:${rawBody}`)}`;
}

// ---------- what a subscription gives ----------

/** The parts of Paddle's subscription entity the relay reads. */
export interface PaddleSubscription {
  id: string;
  status: string; // trialing | active | past_due | paused | canceled
  customer_id?: string;
  transaction_id?: string; // only on subscription.created: the checkout that started it
  next_billed_at?: string | null;
  current_billing_period?: { starts_at: string; ends_at: string } | null;
  scheduled_change?: { action: string; effective_at: string } | null;
  items?: { price?: { id?: string } }[];
}

/**
 * Until when this subscription lets its teacher in. Trialing or active: to the end of the current period (the
 * trial, the month, the year), or to a cancellation already scheduled inside it. Past due: the period plus a few
 * days' grace while Paddle retries the card. Paused or canceled: no longer (from when Paddle said so).
 */
export function accessUntil(sub: PaddleSubscription, occurredAt: string): string {
  const periodEnd = sub.current_billing_period?.ends_at ?? sub.next_billed_at ?? null;
  if ((sub.status === "trialing" || sub.status === "active") && periodEnd) {
    const cancelAt = sub.scheduled_change?.action === "cancel" ? sub.scheduled_change.effective_at : null;
    return cancelAt && Date.parse(cancelAt) < Date.parse(periodEnd) ? cancelAt : periodEnd;
  }
  if (sub.status === "past_due" && periodEnd) return new Date(Date.parse(periodEnd) + PAST_DUE_GRACE_DAYS * DAY_MS).toISOString();
  return occurredAt;
}

// ---------- notifications ----------

export interface PaddleEvent {
  event_id?: string;
  event_type: string;
  occurred_at: string;
  data: Record<string, unknown>;
}

interface SubRecord {
  keyHash: string;
  status: string;
  until: string;
  customerId?: string;
  priceId?: string;
  lastEventAt: string;
}

async function readJson<T>(bucket: R2Bucket, key: string): Promise<T | null> {
  const o = await bucket.get(key);
  return o ? ((await o.json()) as T) : null;
}

async function writeKeyMeta(bucket: R2Bucket, keyHash: string, subId: string, created: string, status: string, until: string) {
  await bucket.put(KEYS + keyHash, "", { customMetadata: { name: `paddle-${subId}`, created, sub: subId, status, until } });
}

export type EventOutcome = "created" | "updated" | "linked" | "stale" | "ignored";

/**
 * Applies one notification. A subscription seen for the first time gets a new key, kept for one showing on the
 * thank-you page; later notifications move its end date. Notifications can arrive out of order or twice: an older
 * one than the last applied changes nothing, and the same one twice changes nothing more.
 */
export async function applyEvent(bucket: R2Bucket, event: PaddleEvent, now: Date = new Date()): Promise<EventOutcome> {
  const type = event.event_type;

  // The checkout's transaction names the subscription it paid for: link it, for the thank-you page. Renewals and
  // card updates (origin subscription_recurring, subscription_payment_method_change, ...) have no page to serve.
  if (type === "transaction.completed" || type === "transaction.paid") {
    const txn = event.data as { id?: string; subscription_id?: string | null; origin?: string };
    if (!txn.id || !txn.subscription_id) return "ignored";
    if (txn.origin && txn.origin !== "web") return "ignored";
    if (!(await bucket.head(TXNS + txn.id))) await bucket.put(TXNS + txn.id, txn.subscription_id);
    return "linked";
  }

  if (!type.startsWith("subscription.")) return "ignored";
  const sub = event.data as unknown as PaddleSubscription;
  if (!sub?.id || !sub.status) return "ignored";

  const until = accessUntil(sub, event.occurred_at);
  const existing = await readJson<SubRecord>(bucket, SUBS + sub.id);
  if (sub.transaction_id && !(await bucket.head(TXNS + sub.transaction_id))) await bucket.put(TXNS + sub.transaction_id, sub.id);

  if (existing) {
    if (Date.parse(event.occurred_at) < Date.parse(existing.lastEventAt)) return "stale";
    const record: SubRecord = { ...existing, status: sub.status, until, customerId: sub.customer_id ?? existing.customerId, priceId: sub.items?.[0]?.price?.id ?? existing.priceId, lastEventAt: event.occurred_at };
    await bucket.put(SUBS + sub.id, JSON.stringify(record));
    const keyObj = await bucket.head(KEYS + existing.keyHash);
    if (keyObj) await writeKeyMeta(bucket, existing.keyHash, sub.id, keyObj.customMetadata?.created ?? now.toISOString(), sub.status, until);
    return "updated";
  }

  // First sight of this subscription (usually subscription.created; any later one works too if that was missed).
  const key = newKey();
  const keyHash = await fingerprint(key);
  await writeKeyMeta(bucket, keyHash, sub.id, now.toISOString(), sub.status, until);
  const record: SubRecord = { keyHash, status: sub.status, until, customerId: sub.customer_id, priceId: sub.items?.[0]?.price?.id, lastEventAt: event.occurred_at };
  await bucket.put(SUBS + sub.id, JSON.stringify(record));
  await bucket.put(CLAIMS + sub.id, key, { customMetadata: { created: now.toISOString() } });
  return "created";
}

// ---------- the thank-you page ----------

export type ClaimResult = { key: string } | { pending: true } | { gone: true };

/**
 * The new key for the checkout that just finished, once. Pending until Paddle's notifications have arrived (the
 * page asks again); gone once shown, so a link passed around later shows nothing.
 */
export async function claimKey(bucket: R2Bucket, transactionId: string): Promise<ClaimResult> {
  if (!/^txn_[a-z0-9]{10,64}$/.test(transactionId)) return { gone: true };
  const link = await bucket.get(TXNS + transactionId);
  if (!link) return { pending: true };
  const subId = await link.text();
  const claim = await bucket.get(CLAIMS + subId);
  if (!claim) return (await bucket.head(SUBS + subId)) ? { gone: true } : { pending: true };
  const key = await claim.text();
  await bucket.delete(CLAIMS + subId);
  return { key };
}

/** For support (master key only): a new key for a subscription, replacing the old one, e.g. when a teacher lost theirs. */
export async function reissueKey(bucket: R2Bucket, subId: string, now: Date = new Date()): Promise<string | null> {
  const record = await readJson<SubRecord>(bucket, SUBS + subId);
  if (!record) return null;
  await bucket.delete(KEYS + record.keyHash);
  await bucket.delete(CLAIMS + subId);
  const key = newKey();
  const keyHash = await fingerprint(key);
  await writeKeyMeta(bucket, keyHash, subId, now.toISOString(), record.status, record.until);
  await bucket.put(SUBS + subId, JSON.stringify({ ...record, keyHash }));
  return key;
}

/** The subscription and customer behind a paid key, for opening Paddle's customer portal. */
export async function subscriptionOfKey(bucket: R2Bucket, key: string): Promise<{ subId: string; customerId?: string } | null> {
  const o = await bucket.head(KEYS + (await fingerprint(key)));
  const subId = o?.customMetadata?.sub;
  if (!subId) return null;
  const record = await readJson<SubRecord>(bucket, SUBS + subId);
  return { subId, customerId: record?.customerId };
}

/** Unclaimed keys older than this are deleted by the daily job: a teacher who never saw theirs asks for a new one. */
export const CLAIM_DAYS = 30;

export async function dropOldClaims(bucket: R2Bucket, now: Date = new Date()): Promise<number> {
  const old: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: CLAIMS, cursor, include: ["customMetadata"] } as R2ListOptions);
    for (const o of page.objects) {
      const created = Date.parse(o.customMetadata?.created ?? o.uploaded.toISOString());
      if (now.getTime() - created > CLAIM_DAYS * DAY_MS) old.push(o.key);
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  if (old.length) await bucket.delete(old);
  return old.length;
}

// ---------- Paddle's API ----------

export function paddleApiBase(env: { PADDLE_ENV?: string }): string {
  return env.PADDLE_ENV === "live" ? "https://api.paddle.com" : "https://sandbox-api.paddle.com";
}

/** A one-off link to Paddle's customer portal for this subscription: change the card, see invoices, cancel. */
export async function portalUrl(env: { PADDLE_ENV?: string; PADDLE_API_KEY?: string }, customerId: string, subId: string): Promise<string | null> {
  if (!env.PADDLE_API_KEY) return null;
  const res = await fetch(`${paddleApiBase(env)}/customers/${encodeURIComponent(customerId)}/portal-sessions`, {
    method: "POST",
    headers: { authorization: `Bearer ${env.PADDLE_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ subscription_ids: [subId] }),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { data?: { urls?: { general?: { overview?: string }; subscriptions?: { cancel_subscription?: string; update_subscription_payment_method?: string }[] } } };
  return body.data?.urls?.general?.overview ?? null;
}
