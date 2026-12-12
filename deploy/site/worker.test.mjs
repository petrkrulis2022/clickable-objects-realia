// node --test deploy/site/
// The Worker in front of the site, called with real URLs (wrangler dev rewrites the host, so these rules
// can't be seen locally any other way).
import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { parseRange } from "./worker.js";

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
