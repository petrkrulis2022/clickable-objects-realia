// What a host's key gives, in one line for the popup. The relay answers GET /billing/status with this shape
// (apps/realia-relay-cf/src/teacherKeys.ts, KeyAccess); a key it doesn't know is null.

export interface KeyAccess {
  plan: "pilot" | "paid";
  until?: string;
  status?: string;
  ok: boolean;
}

export interface PlanLine {
  text: string;
  /** The plan can be managed at Paddle (card, invoices, cancel). */
  manage: boolean;
  /** The way forward is the website: get a key, or start again. */
  renew: boolean;
}

/** Where a host gets a key or starts again. */
export const PLANS_URL = "https://vennmeet.dev/pricing/";

const DAY_MS = 24 * 60 * 60 * 1000;
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export function planLine(access: KeyAccess | null, now: Date = new Date()): PlanLine {
  if (!access) return { text: "This key isn't one VennMeet issued. Check it, or get one at vennmeet.dev.", manage: false, renew: true };
  if (access.plan === "pilot") return { text: "Pilot key. Thank you for trying VennMeet.", manage: false, renew: false };
  if (!access.ok || !access.until) return { text: "Your plan has ended. Start again at vennmeet.dev.", manage: false, renew: true };
  if (access.status === "past_due") return { text: "Your last payment didn't go through. Update your card under Manage plan.", manage: true, renew: false };
  if (access.status === "trialing") {
    const left = Math.max(1, Math.ceil((Date.parse(access.until) - now.getTime()) / DAY_MS));
    return { text: `Free trial: ${left} ${left === 1 ? "day" : "days"} left.`, manage: true, renew: false };
  }
  return { text: `Plan active until ${day(access.until)}.`, manage: true, renew: false };
}
