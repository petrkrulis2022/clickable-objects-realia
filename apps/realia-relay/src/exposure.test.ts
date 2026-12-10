import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { createRelay } from "./relay.js";

// What a relay on the internet must refuse, over real sockets and real HTTP.

const PACKS = join(import.meta.dirname, "..", "packs");
const EXT = `chrome-extension://${"a".repeat(32)}`;
let tmp: string;
let relay: ReturnType<typeof createRelay>;
let port: number;

before(async () => {
  tmp = mkdtempSync(join(tmpdir(), "realia-exposure-"));
  relay = createRelay({
    port: 0,
    dirs: { bundledPacks: PACKS, customPacks: join(tmp, "custom"), reports: join(tmp, "reports"), rooms: join(tmp, "rooms") },
    log: () => {},
    allowedOrigins: ["https://meet.google.com"],
    maxPayload: 1024,
    maxConnections: 3,
    uploadKey: "k3y-for-tests",
    publicUrl: "https://relay.example.test/",
  });
  port = await relay.listen();
});

after(async () => {
  await relay.close();
  rmSync(tmp, { recursive: true, force: true });
});

/** Resolves with how the socket ended: "open" (then closed by us), or the close code / HTTP status that refused it. */
function attempt(origin: string | undefined, then?: (ws: WebSocket) => void): Promise<string> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://localhost:${port}`, origin ? { origin } : undefined);
    ws.on("unexpected-response", (_req, res) => resolve(`http ${res.statusCode}`));
    ws.on("error", () => {});
    ws.on("open", () => {
      then?.(ws);
      if (!then) {
        ws.close();
        resolve("open");
      }
    });
    ws.on("close", (code) => resolve(`close ${code}`));
  });
}

test("a socket from Meet is accepted; from any other web page it is refused before it opens", async () => {
  assert.equal(await attempt("https://meet.google.com"), "open");
  assert.equal(await attempt("https://evil.example"), "http 401");
  assert.equal(await attempt("https://meet.google.com.evil.example"), "http 401");
});

test("a client that sends no Origin (not a browser page) is not restricted: the check guards browsers", async () => {
  assert.equal(await attempt(undefined), "open");
});

test("an oversized message closes the socket instead of being parsed", async () => {
  const result = await attempt("https://meet.google.com", (ws) => ws.send("x".repeat(5000)));
  assert.equal(result, "close 1009");
});

test("past the connection cap, a new socket is told the relay is busy", async () => {
  const held: WebSocket[] = [];
  for (let i = 0; i < 3; i++) {
    const ws = new WebSocket(`ws://localhost:${port}`, { origin: "https://meet.google.com" });
    await new Promise((r) => ws.once("open", r));
    held.push(ws);
  }
  const result = await attempt("https://meet.google.com", () => {});
  held.forEach((w) => w.close());
  assert.equal(result, "close 1013");
});

test("saving a lesson needs the upload key; listing lessons does not", async () => {
  const base = `http://localhost:${port}`;
  const body = JSON.stringify({ pack: { id: "x" } });
  const headers = { "content-type": "application/json" };
  const noKey = await fetch(`${base}/packs`, { method: "POST", headers, body });
  assert.equal(noKey.status, 401);
  const wrongKey = await fetch(`${base}/packs`, { method: "POST", headers: { ...headers, "x-upload-key": "nope" }, body });
  assert.equal(wrongKey.status, 401);
  // With the key it gets past the gate and is judged on its content (this pack is invalid), not refused as unauthorised.
  const withKey = await fetch(`${base}/packs`, { method: "POST", headers: { ...headers, "x-upload-key": "k3y-for-tests" }, body });
  assert.notEqual(withKey.status, 401);
  assert.equal((await fetch(`${base}/packs`)).status, 200);
});

test("the preflight from the extension allows the upload-key header, and a web page still gets nothing", async () => {
  const base = `http://localhost:${port}`;
  const ok = await fetch(`${base}/packs`, { method: "OPTIONS", headers: { origin: EXT, "access-control-request-method": "POST" } });
  assert.equal(ok.status, 204);
  assert.match(ok.headers.get("access-control-allow-headers") ?? "", /x-upload-key/);
  const page = await fetch(`${base}/packs`, { method: "OPTIONS", headers: { origin: "https://evil.example" } });
  assert.equal(page.status, 403);
});

test("/health answers, so a host can check the relay is alive", async () => {
  const res = await fetch(`http://localhost:${port}/health`);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "ok");
});
