// End to end against a running relay (local `wrangler dev`, or the deployed one):
//   node test/e2e.mjs http://localhost:8787 [path/to/wrangler-dev.log] [upload-key]
// With the dev server's log file it also opens the lesson report the relay writes when a lesson ends.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import WebSocket from "ws";

const base = (process.argv[2] || "http://localhost:8787").replace(/\/$/, "");
const logFile = process.argv[3];
const uploadKey = process.argv[4] || "e2ekey";
const wsBase = base.replace(/^http/, "ws");
const MEET = "https://meet.google.com";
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

const code = () => "E2E" + Math.random().toString(36).slice(2, 7).toUpperCase();

/** A socket that buffers what it receives, so a check can wait for a particular message. */
function client(roomCode, origin = MEET) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBase}/room/${roomCode}`, { origin });
    const inbox = [];
    const waiters = [];
    let closed = null;
    ws.on("message", (raw) => { inbox.push(JSON.parse(raw.toString())); waiters.splice(0).forEach((w) => w()); });
    ws.on("close", (c, r) => { closed = { code: c, reason: r.toString() }; waiters.splice(0).forEach((w) => w()); });
    ws.on("unexpected-response", (_q, res) => reject(new Error(`refused: HTTP ${res.statusCode}`)));
    ws.on("error", () => {});
    ws.on("open", () => resolve({
      ws,
      send: (m) => ws.send(typeof m === "string" ? m : JSON.stringify(m)),
      closedWith: () => closed,
      async waitFor(pred, ms = 4000) {
        const end = Date.now() + ms;
        for (;;) {
          const i = inbox.findIndex(pred);
          if (i >= 0) return inbox.splice(i, 1)[0];
          if (Date.now() > end) throw new Error(`timed out; got ${JSON.stringify(inbox).slice(0, 300)}`);
          await new Promise((r) => { const t = setTimeout(r, end - Date.now()); waiters.push(() => { clearTimeout(t); r(); }); });
        }
      },
      async waitClose(ms = 4000) {
        const end = Date.now() + ms;
        while (!closed && Date.now() < end) await new Promise((r) => { const t = setTimeout(r, 50); waiters.push(() => { clearTimeout(t); r(); }); });
        if (!closed) throw new Error("socket was not closed");
        return closed;
      },
    }));
  });
}

await check("/health answers", async () => {
  const r = await fetch(`${base}/health`);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), "ok");
});

await check("the lesson list has the four built-in lessons", async () => {
  const { packs } = await (await fetch(`${base}/packs`)).json();
  for (const id of ["a2-prepositions-place", "a2-introducing-yourself-demo", "conditionals-1-dec", "demo-modals"]) {
    assert.ok(packs.some((p) => p.id === id && !p.custom), id);
  }
});

/** The host's side: open /room/new and create; the relay picks the code and answers with the host key. */
async function createRoom(packId = "a2-prepositions-place") {
  const c = await client("new");
  c.send({ type: "join", code: "", create: true, packId });
  const state = await c.waitFor((m) => m.type === "state");
  const hosting = await c.waitFor((m) => m.type === "hosting");
  return { c, state, code: hosting.code, hostKey: hosting.hostKey };
}

let lessonCode;
await check("a full lesson: the teacher creates the room, the student joins with the code, a wrong drop goes back, a right one is accepted", async () => {
  const made = await createRoom("a2-prepositions-place");
  const teacher = made.c;
  lessonCode = made.code;
  assert.match(lessonCode, /^L[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}$/, "a lesson room's code starts with L");
  assert.equal(made.state.yourRole, "teacher");
  const lesson = await teacher.waitFor((m) => m.type === "lesson");
  assert.match(lesson.lesson.link, /^\/packs\/a2-prepositions-place\/[A-Za-z0-9_-]{16}$/, "the teacher gets the lesson's link");
  assert.ok(lesson.lesson.items[0].key.length > 0, "the teacher gets the answer key");

  const student = await client(lessonCode);
  student.send({ type: "join", code: lessonCode });
  const ss = await student.waitFor((m) => m.type === "state");
  assert.equal(ss.yourRole, "student");
  await teacher.waitFor((m) => m.type === "peer" && m.role === "student" && m.connected);
  assert.ok(!JSON.stringify(ss).includes('"key"'), "the student's state carries no answer key");

  student.send({ type: "move", id: "keys", pos: { x: 0.2, y: 0.4 } });
  student.send({ type: "drop", id: "keys", zoneId: "under_table" });
  const wrong = await student.waitFor((m) => m.type === "verdict");
  assert.equal(wrong.correct, false);

  student.send({ type: "move", id: "keys", pos: { x: 0.2, y: 0.4 } });
  student.send({ type: "drop", id: "keys", zoneId: "on_table" });
  const right = await student.waitFor((m) => m.type === "verdict");
  assert.equal(right.correct, true);
  assert.equal(right.feedback, "The keys are on the table.");

  // a third person cannot get in
  const third = await client(lessonCode);
  third.send({ type: "join", code: lessonCode });
  assert.equal((await third.waitClose()).code, 4000);

  teacher.ws.close();
  student.ws.close();
  await new Promise((r) => setTimeout(r, 1500)); // the room writes its report when the last person leaves
});

await check("a socket from any website other than Meet is refused", async () => {
  await assert.rejects(client(code(), "https://example.com"), /HTTP 401/);
});

await check("a socket without a room code is refused", async () => {
  const refused = await new Promise((resolve) => {
    const ws = new WebSocket(`${wsBase}/room/`, { origin: MEET });
    ws.on("unexpected-response", (_q, res) => resolve(res.statusCode));
    ws.on("open", () => { ws.close(); resolve("opened"); });
    ws.on("error", () => {});
  });
  assert.equal(refused, 400);
});

await check("a socket only joins the room it was routed to", async () => {
  const made = await createRoom();
  const c = await client(made.code);
  c.send({ type: "join", code: "SOMEOTHER" });
  assert.equal((await c.waitClose()).code, 4004);
  made.c.ws.close();
});

await check("a join never makes a room: an unknown code is refused", async () => {
  const c = await client(code());
  c.send({ type: "join", code: new URL(c.ws.url).pathname.split("/")[2] });
  assert.equal((await c.waitClose()).code, 4004);
});

await check("a room is only created through /room/new, and that mark can't be forged", async () => {
  const c = await client(code());
  c.send({ type: "join", code: "", create: true });
  assert.equal((await c.waitClose()).code, 4003);
  const forged = await new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBase}/room/${code()}`, { origin: MEET, headers: { "x-room-create": "1" } });
    ws.on("open", () => resolve(ws));
    ws.on("unexpected-response", (_q, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    ws.on("error", () => {});
  });
  const closed = new Promise((r) => forged.on("close", (c2) => r(c2)));
  forged.send(JSON.stringify({ type: "join", code: "", create: true }));
  assert.equal(await closed, 4003);
});

await check("roles come from the room: the code makes a student, only the host key gives the teacher's seat back", async () => {
  const made = await createRoom();
  const student = await client(made.code);
  student.send({ type: "join", code: made.code });
  assert.equal((await student.waitFor((m) => m.type === "state")).yourRole, "student");
  made.c.ws.close();
  await new Promise((r) => setTimeout(r, 300));
  const impostor = await client(made.code);
  impostor.send({ type: "join", code: made.code, hostKey: "not-the-key" });
  assert.equal((await impostor.waitClose()).code, 4000, "a wrong key gets no seat: the student's is taken, the teacher's isn't theirs");
  const back = await client(made.code);
  back.send({ type: "join", code: made.code, hostKey: made.hostKey });
  assert.equal((await back.waitFor((m) => m.type === "state")).yourRole, "teacher");
  await back.waitFor((m) => m.type === "lesson");
  back.ws.close();
  student.ws.close();
});

await check("an oversized message closes the socket", async () => {
  const c = await client(code());
  c.send("x".repeat(70 * 1024));
  assert.equal((await c.waitClose()).code, 4009);
});

await check("saving a lesson needs the upload key", async () => {
  const r = await fetch(`${base}/packs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pack: { id: "x" } }) });
  assert.equal(r.status, 401);
});

const customId = "e2e-" + Math.random().toString(36).slice(2, 8);
let customLink;
await check("with the key, a teacher's own lesson is saved to R2, listed, readable at its link and only there", async () => {
  const demo = JSON.parse(readFileSync(new URL("../../realia-relay/packs/a2-introducing-yourself-demo.json", import.meta.url), "utf8"));
  const pack = { ...demo, id: customId, title: "E2E saved lesson" };
  const r = await fetch(`${base}/packs`, { method: "POST", headers: { "content-type": "application/json", "x-upload-key": uploadKey }, body: JSON.stringify({ pack, plan: "# plan" }) });
  const body = await r.json();
  assert.equal(r.status, 200, JSON.stringify(body));
  customLink = body.link;
  const { packs } = await (await fetch(`${base}/packs`)).json();
  assert.ok(packs.some((p) => p.id === customId && p.custom && p.title === "E2E saved lesson"));
  assert.equal((await fetch(`${base}${customLink}`)).status, 200);
  assert.equal(await (await fetch(`${base}${customLink}/plan`)).text(), "# plan");
  assert.equal((await fetch(`${base}/packs/${customId}/wrongtoken12345`)).status, 404);
  const again = await fetch(`${base}/packs`, { method: "POST", headers: { "content-type": "application/json", "x-upload-key": uploadKey }, body: JSON.stringify({ pack }) });
  assert.equal(again.status, 409, "saving over it without its link's token is refused");
});

await check("a room plays the teacher's own saved lesson", async () => {
  const { c: t } = await createRoom(customId);
  const lesson = await t.waitFor((m) => m.type === "lesson");
  assert.equal(lesson.lesson.title, "E2E saved lesson");
  t.ws.close();
});

await check("the extension's pages may call the API; a website may not", async () => {
  const ext = `chrome-extension://${"a".repeat(32)}`;
  const ok = await fetch(`${base}/packs`, { method: "OPTIONS", headers: { origin: ext, "access-control-request-method": "POST" } });
  assert.equal(ok.status, 204);
  assert.match(ok.headers.get("access-control-allow-headers") ?? "", /x-upload-key/);
  assert.equal((await fetch(`${base}/packs`, { headers: { origin: "https://example.com" } })).status, 403);
});

if (logFile) {
  await check("when the lesson ended, its report was written to R2 and opens at its link", async () => {
    const log = readFileSync(logFile, "utf8");
    const m = log.match(new RegExp(`report ready: \\S*/r/(${lessonCode})/([A-Za-z0-9_-]+)`));
    assert.ok(m, "no 'report ready' line for the lesson in the log");
    const r = await fetch(`${base}/r/${m[1]}/${m[2]}`);
    assert.equal(r.status, 200);
    assert.match(await r.text(), /Lesson report/);
    assert.equal((await fetch(`${base}/r/${m[1]}/wrong`)).status, 404);
  });
}

console.log(results.join("\n"));
const total = results.length;
console.log(`\n${passed}/${total} passed`);
process.exit(passed === total ? 0 : 1);
