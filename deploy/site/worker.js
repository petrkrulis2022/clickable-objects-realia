// The VennMeet website. Every request reaches this Worker before the static files (run_worker_first), so the
// rules below hold for every page, image and demo in ../../site.

const APEX = "vennmeet.dev";

const HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  // The demos are framed by the site itself, never by anyone else.
  "X-Frame-Options": "SAMEORIGIN",
};

// Static assets answer a Range request with the whole file (200), and Safari will not play a video without
// byte ranges, so the videos get their ranges here. Anything else that asks for a range gets the whole file.
const RANGED = /\.(mp4|webm)$/;

// /x/<id>, the homework player's address for one exercise set. Ids are 12 characters (@vennmeet/exercises); a
// cut-off or mistyped one still gets the player, which says what's wrong with the link better than a 404 page.
// No dot, so the player's own files (/x/player.js) are never caught.
const HOMEWORK = /^\/x\/[A-Za-z0-9_-]{1,64}\/?$/;

// The teacher studio, /studio/ (built from apps/vennmeet-studio). Its own strict policy: scripts and styles only from
// its files, never inline; network only to the site, the relay and the six AI providers a teacher may connect with
// their own key (packages/vennmeet-ai); fonts from Google Fonts; never framed by anyone. The homework player's
// preview (/x/preview) is the one frame it opens, from this site. On a local copy (wrangler dev on localhost) a
// local relay is allowed too, for the studio's ?relay= development switch; the live site never allows it.
const STUDIO = /^\/studio(\/|$)/;
export const STUDIO_CONNECT = [
  "'self'",
  "https://relay.vennmeet.dev",
  "https://api.anthropic.com",
  "https://api.openai.com",
  "https://generativelanguage.googleapis.com",
  "https://openrouter.ai",
  "https://api.meta.ai",
  "https://api.x.ai",
];

export function studioCsp(local = false) {
  const connect = local ? [...STUDIO_CONNECT, "http://localhost:*", "http://127.0.0.1:*"] : STUDIO_CONNECT;
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    `connect-src ${connect.join(" ")}`,
    "img-src 'self' data: blob:",
    "frame-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

// "bytes=a-b", "bytes=a-" or "bytes=-n" -> {start, end}; null = ignore the header (whole file); "bad" = 416.
export function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!m || (m[1] === "" && m[2] === "")) return null;
  if (m[1] === "") {
    const n = Number(m[2]);
    return n === 0 ? "bad" : { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(m[1]);
  const end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  return start >= size || start > end ? "bad" : { start, end };
}

// Copies bytes start..end of body into writable, then stops reading.
async function copyRange(body, start, end, writable) {
  const reader = body.getReader();
  const writer = writable.getWriter();
  let pos = 0;
  try {
    while (pos <= end) {
      const { done, value } = await reader.read();
      if (done) break;
      const a = Math.max(start - pos, 0);
      const b = Math.min(end + 1 - pos, value.byteLength);
      if (b > a) await writer.write(value.subarray(a, b));
      pos += value.byteLength;
    }
    await writer.close();
  } finally {
    reader.cancel().catch(() => {});
  }
}

async function ranged(request, res, ctx) {
  const header = request.headers.get("range");
  if (!header || request.method !== "GET" || res.status !== 200 || !res.body || res.headers.get("content-encoding")) return null;
  // The assets binding may leave out Content-Length; then the file (a few MB) is read whole and cut.
  const known = Number(res.headers.get("content-length"));
  const whole = known > 0 ? null : new Uint8Array(await res.arrayBuffer());
  const size = whole ? whole.byteLength : known;
  const r = size > 0 ? parseRange(header, size) : null;
  if (r === null) return whole ? new Response(whole, res) : null;
  if (r === "bad") {
    if (!whole) res.body.cancel().catch(() => {});
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  }
  const length = r.end - r.start + 1;
  let body;
  if (whole) {
    body = whole.slice(r.start, r.end + 1);
  } else {
    // FixedLengthStream (Workers) sends a real Content-Length; the tests run in Node, which has only TransformStream.
    const { readable, writable } = typeof FixedLengthStream === "function" ? new FixedLengthStream(length) : new TransformStream();
    const job = copyRange(res.body, r.start, r.end, writable);
    if (ctx && ctx.waitUntil) ctx.waitUntil(job); else job.catch(() => {});
    body = readable;
  }
  const out = new Response(body, { status: 206, headers: res.headers });
  out.headers.set("Content-Range", `bytes ${r.start}-${r.end}/${size}`);
  out.headers.set("Content-Length", String(length));
  return out;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // One address: https://vennmeet.dev. (Local `wrangler dev` runs on localhost and is left alone.)
    if (url.hostname === `www.${APEX}` || (url.hostname === APEX && url.protocol === "http:")) {
      url.hostname = APEX;
      url.protocol = "https:";
      return Response.redirect(url.toString(), 301);
    }

    // A homework link, /x/<id>: every set is shown by the same page, site/x/index.html, which reads the id from
    // the address.
    const homework = HOMEWORK.test(url.pathname);
    const res = await env.ASSETS.fetch(homework ? new Request(new URL("/x/", url), request) : request);
    const media = RANGED.test(url.pathname);
    const out = (media && (await ranged(request, res, ctx))) || new Response(res.body, res);
    if (media && (out.status === 200 || out.status === 206)) out.headers.set("Accept-Ranges", "bytes");
    for (const [name, value] of Object.entries(HEADERS)) out.headers.set(name, value);
    // The student page and the homework links are links the teacher sends, and the thank-you page follows a
    // checkout: none is something to find in a search engine.
    if (/^\/(join|thanks|x)(\/|$)/.test(url.pathname)) out.headers.set("X-Robots-Tag", "noindex");
    // The teacher studio: a tool behind a key, not a page to find; with its own policy.
    if (STUDIO.test(url.pathname)) {
      out.headers.set("X-Robots-Tag", "noindex");
      out.headers.set("Content-Security-Policy", studioCsp(url.hostname === "localhost" || url.hostname === "127.0.0.1"));
      out.headers.set("X-Frame-Options", "DENY");
    }
    return out;
  },
};
