// node --test deploy/site/
// The Worker in front of the site, called with real URLs (wrangler dev rewrites the host, so these rules
// can't be seen locally any other way).
import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { parseRange, studioCsp } from "./worker.js";

const assets = {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/nope") return new Response("missing", { status: 404, headers: { "content-type": "text/html" } });
    // a.mp4 comes with its length, b.mp4 without (as the real assets binding sends it).
    if (pathname.endsWith("a.mp4")) return new Response(chunked(VIDEO, 256), { status: 200, headers: { "content-type": "video/mp4", "content-length": String(VIDEO.byteLength) } });
    if (pathname.endsWith("b.mp4")) return new Response(chunked(VIDEO, 256), { status: 200, headers: { "content-type": "video/mp4" } });
    return new Response(`file ${pathname}`, { status: 200, headers: { "content-type": "text/html", etag: '"abc"' } });
  },
};
const get = (url, headers = {}) => worker.fetch(new Request(url, { headers }), { ASSETS: assets });
// 3000 bytes, each byte = its position mod 256, sent in small chunks so a range crosses chunk edges.
const VIDEO = Uint8Array.from({ length: 3000 }, (_, i) => i % 256);
function chunked(bytes, size) {
  let i = 0;
  return new ReadableStream({ pull(c) { if (i >= bytes.length) return c.close(); c.enqueue(bytes.slice(i, i + size)); i += size; } });
}

test("www goes to the apex, keeping the path and query", async () => {
  const res = await get("https://www.vennmeet.dev/join/?lang=en");
  assert.equal(res.status, 301);
  assert.equal(res.headers.get("location"), "https://vennmeet.dev/join/?lang=en");
});

test("plain http goes to https, on www too", async () => {
  for (const url of ["http://vennmeet.dev/install/", "http://www.vennmeet.dev/install/"]) {
    const res = await get(url);
    assert.equal(res.status, 301, url);
    assert.equal(res.headers.get("location"), "https://vennmeet.dev/install/", url);
  }
});

test("https on the apex is served, with the security headers", async () => {
  const res = await get("https://vennmeet.dev/");
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "file /");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.equal(res.headers.get("x-frame-options"), "SAMEORIGIN");
  assert.equal(res.headers.get("etag"), '"abc"', "the asset's own headers are kept");
  assert.equal(res.headers.get("x-robots-tag"), null);
});

test("the student page is kept out of search engines; nothing else is", async () => {
  for (const path of ["/join", "/join/", "/join/index.html", "/thanks/", "/thanks"]) {
    assert.equal((await get(`https://vennmeet.dev${path}`)).headers.get("x-robots-tag"), "noindex", path);
  }
  for (const path of ["/install/", "/joinery", "/", "/pricing/", "/thanksgiving"]) {
    assert.equal((await get(`https://vennmeet.dev${path}`)).headers.get("x-robots-tag"), null, path);
  }
});

test("a missing page keeps its 404 and still gets the headers", async () => {
  const res = await get("https://vennmeet.dev/nope");
  assert.equal(res.status, 404);
  assert.equal(res.headers.get("x-frame-options"), "SAMEORIGIN");
});

test("local development (localhost) is never redirected", async () => {
  const res = await get("http://localhost:8799/");
  assert.equal(res.status, 200);
});

test("a video answers byte ranges (Safari needs them), with or without a known length", async () => {
  for (const name of ["a", "b"]) {
    const res = await get(`https://vennmeet.dev/video/${name}.mp4`, { range: "bytes=1000-1009" });
    assert.equal(res.status, 206);
    assert.equal(res.headers.get("content-range"), "bytes 1000-1009/3000");
    assert.equal(res.headers.get("content-length"), "10");
    assert.equal(res.headers.get("accept-ranges"), "bytes");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], [...VIDEO.slice(1000, 1010)]);
  }
  const b = await get("https://vennmeet.dev/video/b.mp4", { range: "bytes=5000-" });
  assert.equal(b.status, 416);
});

test("open and suffix ranges, the whole file, and an impossible range", async () => {
  const tail = await get("https://vennmeet.dev/video/a.mp4", { range: "bytes=2990-" });
  assert.equal(tail.status, 206);
  assert.equal((await tail.arrayBuffer()).byteLength, 10);
  const last = await get("https://vennmeet.dev/video/a.mp4", { range: "bytes=-5" });
  assert.equal(last.headers.get("content-range"), "bytes 2995-2999/3000");
  const whole = await get("https://vennmeet.dev/video/a.mp4");
  assert.equal(whole.status, 200);
  assert.equal(whole.headers.get("accept-ranges"), "bytes");
  assert.equal((await whole.arrayBuffer()).byteLength, 3000);
  const bad = await get("https://vennmeet.dev/video/a.mp4", { range: "bytes=5000-" });
  assert.equal(bad.status, 416);
  assert.equal(bad.headers.get("content-range"), "bytes */3000");
});

test("pages ignore ranges and are sent whole", async () => {
  const res = await get("https://vennmeet.dev/", { range: "bytes=0-1" });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("accept-ranges"), null);
});

test("range parsing", () => {
  assert.deepEqual(parseRange("bytes=0-1", 10), { start: 0, end: 1 });
  assert.deepEqual(parseRange("bytes=5-99", 10), { start: 5, end: 9 });
  assert.deepEqual(parseRange("bytes=-20", 10), { start: 0, end: 9 });
  assert.equal(parseRange("bytes=0-1,4-5", 10), null);
  assert.equal(parseRange("items=0-1", 10), null);
  assert.equal(parseRange("bytes=-0", 10), "bad");
  assert.equal(parseRange("bytes=7-3", 10), "bad");
});

test("a homework link is the player page, kept out of search engines; the player's script is itself", async () => {
  const seen = [];
  const spy = { fetch: (request) => (seen.push(new URL(request.url).pathname), assets.fetch(request)) };
  const at = (path) => worker.fetch(new Request(`https://vennmeet.dev${path}`), { ASSETS: spy });
  for (const path of ["/x/abc234defghj", "/x/abc234defghj/", "/x/cut-off"]) {
    const res = await at(path);
    assert.equal(res.status, 200, path);
    assert.equal(await res.text(), "file /x/", path);
    assert.equal(res.headers.get("x-robots-tag"), "noindex", path);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff", path);
  }
  const script = await at("/x/player.js");
  assert.equal(await script.text(), "file /x/player.js");
  assert.equal(script.headers.get("x-robots-tag"), "noindex");
  // Deeper paths are not homework links: they go to the files as asked (and to the 404 page).
  await at("/x/a/b");
  assert.deepEqual(seen, ["/x/", "/x/", "/x/", "/x/player.js", "/x/a/b"]);
  assert.equal((await at("/xylophone")).headers.get("x-robots-tag"), null);
});

/** A CSP header as { directive: [values] }. */
function policy(header) {
  const out = {};
  for (const part of String(header).split(";")) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) out[name] = values;
  }
  return out;
}

test("the teacher studio has its own strict policy, is never framed, and is kept out of search engines", async () => {
  for (const path of ["/studio/", "/studio", "/studio/index.html", "/studio/assets/index-abc.js"]) {
    const res = await get(`https://vennmeet.dev${path}`);
    assert.equal(res.status, 200, path);
    const csp = policy(res.headers.get("content-security-policy"));
    assert.deepEqual(csp["default-src"], ["'none'"], path);
    assert.deepEqual(csp["script-src"], ["'self'"], `${path}: scripts from files only, never inline`);
    assert.deepEqual(csp["style-src"], ["'self'", "https://fonts.googleapis.com"], path);
    assert.deepEqual(csp["font-src"], ["https://fonts.gstatic.com"], path);
    assert.deepEqual(csp["img-src"], ["'self'", "data:", "blob:"], path);
    assert.deepEqual(csp["frame-ancestors"], ["'none'"], path);
    assert.deepEqual(csp["frame-src"], ["'self'"], `${path}: only the site's own homework preview`);
    assert.deepEqual(csp["base-uri"], ["'none'"], path);
    assert.deepEqual(csp["form-action"], ["'none'"], path);
    assert.equal(res.headers.get("x-frame-options"), "DENY", path);
    assert.equal(res.headers.get("x-robots-tag"), "noindex", path);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff", path);
  }
  const live = policy((await get("https://vennmeet.dev/studio/")).headers.get("content-security-policy"));
  // The relay and the six AI providers (a teacher's own key goes straight to its provider), nothing else.
  assert.deepEqual(live["connect-src"], [
    "'self'",
    "https://relay.vennmeet.dev",
    "https://api.anthropic.com",
    "https://api.openai.com",
    "https://generativelanguage.googleapis.com",
    "https://openrouter.ai",
    "https://api.meta.ai",
    "https://api.x.ai",
  ]);
  assert.ok(!Object.values(live).flat().some((v) => /unsafe|localhost|127\.0\.0\.1|\*$/.test(v)), "no unsafe-inline, no eval, no wildcard, no local relay on the live site");
});

test("a local copy of the studio (wrangler dev) may also reach a local relay; the policy is otherwise the same", async () => {
  const local = policy((await get("http://localhost:8799/studio/")).headers.get("content-security-policy"));
  assert.deepEqual(local["connect-src"].slice(-2), ["http://localhost:*", "http://127.0.0.1:*"]);
  assert.deepEqual(local["script-src"], ["'self'"]);
  assert.equal(studioCsp(false).includes("localhost"), false);
});

test("no other page gets the studio's policy; a page called studio-something isn't the studio", async () => {
  for (const path of ["/", "/x/abc234defghj", "/join/", "/studios", "/studiox/"]) {
    const res = await get(`https://vennmeet.dev${path}`);
    assert.equal(res.headers.get("content-security-policy"), null, path);
    assert.equal(res.headers.get("x-frame-options"), "SAMEORIGIN", path);
  }
  assert.equal((await get("https://vennmeet.dev/studios")).headers.get("x-robots-tag"), null);
});
