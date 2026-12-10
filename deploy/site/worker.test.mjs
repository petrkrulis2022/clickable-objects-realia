// node --test deploy/site/
// The Worker in front of the site, called with real URLs (wrangler dev rewrites the host, so these rules
// can't be seen locally any other way).
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.js";

const assets = {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/nope") return new Response("missing", { status: 404, headers: { "content-type": "text/html" } });
    return new Response(`file ${pathname}`, { status: 200, headers: { "content-type": "text/html", etag: '"abc"' } });
  },
};
const get = (url) => worker.fetch(new Request(url), { ASSETS: assets });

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
  for (const path of ["/join", "/join/", "/join/index.html"]) {
    assert.equal((await get(`https://vennmeet.dev${path}`)).headers.get("x-robots-tag"), "noindex", path);
  }
  for (const path of ["/install/", "/joinery", "/"]) {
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
