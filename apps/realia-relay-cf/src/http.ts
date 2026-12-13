// Small pieces of HTTP the Worker's routes share (worker.ts, studio.ts). Nothing here touches Durable Objects, so
// the route modules that use it can be tested in Node.

/** The VennMeet extension's own pages (any Chrome extension id: the id differs between the store and a local build). */
export const EXTENSION_ORIGIN_RE = /^chrome-extension:\/\/[a-p]{32}$/;

/** The website, for the thank-you page, the homework player and the teacher studio. Override with SITE_ORIGINS. */
export const SITE_ORIGINS_DEFAULT = "https://vennmeet.dev";

export function json(status: number, body: unknown, headers: Headers): Response {
  headers.set("content-type", "application/json");
  return new Response(JSON.stringify(body), { status, headers });
}

/** Compares a secret in constant time (for its length). */
export function sameSecret(given: string | null, expected: string): boolean {
  if (typeof given !== "string" || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

/** "a, b,c" -> {a, b, c}. */
export function originList(value: string): Set<string> {
  return new Set(value.split(",").map((o) => o.trim()).filter(Boolean));
}

export function siteOrigins(env: { SITE_ORIGINS?: string }): Set<string> {
  return originList(env.SITE_ORIGINS ?? SITE_ORIGINS_DEFAULT);
}
