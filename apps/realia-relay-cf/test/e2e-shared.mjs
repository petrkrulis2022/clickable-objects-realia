// End to end for VennMeet shared layers, against a running relay (local `wrangler dev`, or the deployed one):
//   node test/e2e-shared.mjs http://localhost:8787
// What it proves is docs/SPEC-VENNMEET.md's shared layer: propose gives a code, the other side joins with it, both
// see the same cards, the soft lock and the pin hold, and the room is gone once both sides leave.
import assert from "node:assert/strict";
import WebSocket from "ws";

const base = (process.argv[2] || "http://localhost:8787").replace(/\/$/, "");
const wsBase = base.replace(/^http/, "ws");
const MEET = "https://meet.google.com";
const ZOOM = "https://app.zoom.us";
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

/** A socket that buffers what it receives, so a check can wait for a particular message. */
function client(path, origin = MEET) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBase}${path}`, { origin });
    const inbox = [];
    const waiters = [];
    let closed = null;
    const wake = () => waiters.splice(0).forEach((w) => w());
    ws.on("message", (raw) => { inbox.push(JSON.parse(raw.toString())); wake(); });
    ws.on("close", (c, r) => { closed = { code: c, reason: r.toString() }; wake(); });
    ws.on("unexpected-response", (_q, res) => reject(new Error(`refused: HTTP ${res.statusCode}`)));
    ws.on("error", () => {});
    const sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); waiters.push(() => { clearTimeout(t); r(); }); });
    ws.on("open", () => resolve({
      ws,
      send: (m) => ws.send(typeof m === "string" ? m : JSON.stringify(m)),
      close: () => ws.close(),
      async waitFor(pred, ms = 4000) {
        const end = Date.now() + ms;
        for (;;) {
          const i = inbox.findIndex(pred);
          if (i >= 0) return inbox.splice(i, 1)[0];
          if (Date.now() > end) throw new Error(`timed out; got ${JSON.stringify(inbox).slice(0, 300)}`);
          await sleep(end - Date.now());
        }
      },
      async waitClose(ms = 4000) {
        const end = Date.now() + ms;
        while (!closed && Date.now() < end) await sleep(50);
        if (!closed) throw new Error("socket was not closed");
        return closed;
      },
      /** Nothing matching arrives within ms. */
      async quiet(pred, ms = 400) {
        await new Promise((r) => setTimeout(r, ms));
        assert.ok(!inbox.some(pred), `unexpected: ${JSON.stringify(inbox.filter(pred)).slice(0, 200)}`);
      },
    }));
  });
}

async function propose(name = "Ana", origin = MEET) {
  const c = await client("/shared/new", origin);
  c.send({ type: "propose", name });
  const room = await c.waitFor((m) => m.type === "room");
  return { c, room };
}

async function join(code, name = "Ben", origin = ZOOM) {
  const c = await client(`/shared/${code}`, origin);
  c.send({ type: "join", code, name });
  return c;
}

const patchFor = (id, pred = () => true) => (m) => m.type === "patch" && m.changed.some((x) => x.id === id && pred(x));

await check("propose gives a fresh six-character code and an empty room", async () => {
  const { c, room } = await propose("Ana");
  assert.match(room.room.code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
  assert.ok(!room.room.code.startsWith("L"), "an L code would be a lesson room");
  assert.equal(room.you, "Ana");
  assert.deepEqual(room.room.cards, {});
  assert.deepEqual(room.room.present.map((p) => p.name), ["Ana"]);
  c.close();
});

await check("the other side joins with the code (from Zoom), and both see who is in the room", async () => {
  const { c: a, room } = await propose("Ana");
  const b = await join(room.room.code, "Ben");
  const snap = await b.waitFor((m) => m.type === "room");
  assert.equal(snap.room.code, room.room.code);
  assert.deepEqual(snap.room.present.map((p) => p.name), ["Ana", "Ben"]);
  const pres = await a.waitFor((m) => m.type === "present");
  assert.deepEqual(pres.present.map((p) => p.name), ["Ana", "Ben"]);
  a.close(); b.close();
});

await check("a card put by one side reaches both, and rev goes up", async () => {
  const { c: a, room } = await propose("Ana");
  const b = await join(room.room.code, "Ben");
  await b.waitFor((m) => m.type === "room");
  a.send({ type: "put", card: { id: "c1", kind: "decision", text: "Ship on Friday", agreedBy: "both", at: "10:02" } });
  const pa = await a.waitFor(patchFor("c1"));
  const pb = await b.waitFor(patchFor("c1"));
  assert.equal(pb.changed[0].text, "Ship on Friday");
  assert.equal(pa.rev, pb.rev);
  assert.ok(pa.rev >= 1);
  a.close(); b.close();
});

await check("the soft lock: a held card can't be moved by the other side, and is let go after a second of stillness", async () => {
  const { c: a, room } = await propose("Ana");
  const b = await join(room.room.code, "Ben");
  await b.waitFor((m) => m.type === "room");
  a.send({ type: "put", card: { id: "c2", kind: "note", title: "Agenda", text: "1. Budget" } });
  await b.waitFor(patchFor("c2"));
  a.send({ type: "move", id: "c2", pos: { x: 10, y: 20 } });
  await b.waitFor(patchFor("c2", (x) => x.heldBy === "Ana" && x.pos?.x === 10));
  b.send({ type: "move", id: "c2", pos: { x: 99, y: 99 } });
  await a.quiet(patchFor("c2", (x) => x.pos?.x === 99), 300);
  await a.waitFor(patchFor("c2", (x) => x.heldBy === null), 2500);
  a.close(); b.close();
});

await check("a pinned card can't be removed by the other side, and can by the one who pinned it", async () => {
  const { c: a, room } = await propose("Ana");
  const b = await join(room.room.code, "Ben");
  await b.waitFor((m) => m.type === "room");
  a.send({ type: "put", card: { id: "c3", kind: "note", title: "Agenda", text: "fixed" } });
  await b.waitFor(patchFor("c3"));
  a.send({ type: "pin", id: "c3" });
  await b.waitFor(patchFor("c3", (x) => x.pinnedBy === "Ana"));
  b.send({ type: "remove", id: "c3" });
  await a.quiet((m) => m.type === "patch" && m.removed.includes("c3"), 300);
  a.send({ type: "remove", id: "c3" });
  await b.waitFor((m) => m.type === "patch" && m.removed.includes("c3"));
  a.close(); b.close();
});

await check("a reconnect rejoins the same room by its code, cards intact", async () => {
  const { c: a, room } = await propose("Ana");
  const b = await join(room.room.code, "Ben");
  await b.waitFor((m) => m.type === "room");
  a.send({ type: "put", card: { id: "c4", kind: "action", text: "Send the offer", owner: "Ben" } });
  await b.waitFor(patchFor("c4"));
  b.close();
  await a.waitFor((m) => m.type === "present" && m.present.length === 1);
  const b2 = await join(room.room.code, "Ben");
  const snap = await b2.waitFor((m) => m.type === "room");
  assert.equal(snap.room.cards.c4.text, "Send the offer");
  a.close(); b2.close();
});

await check("when both sides leave, the room is gone: the code no longer joins", async () => {
  const { c: a, room } = await propose("Ana");
  const b = await join(room.room.code, "Ben");
  await b.waitFor((m) => m.type === "room");
  a.send({ type: "leave" });
  await b.waitFor((m) => m.type === "present" && m.present.length === 1);
  b.close(); a.close();
  await new Promise((r) => setTimeout(r, 300));
  const late = await join(room.room.code, "Cara");
  assert.equal((await late.waitClose()).code, 4004);
});

await check("an unknown code is refused with 4004", async () => {
  const c = await join("ZZZZZ2", "Cara");
  assert.equal((await c.waitClose()).code, 4004);
});

await check("a join must name the code its address names", async () => {
  const { c: a, room } = await propose("Ana");
  const c = await client(`/shared/${room.room.code}`, ZOOM);
  c.send({ type: "join", code: "ZZZZZ2", name: "Cara" });
  assert.equal((await c.waitClose()).code, 4004);
  a.close();
});

await check("a room can only be created through /shared/new: propose on a code's own address is refused", async () => {
  const c = await client("/shared/QQQQQ2", MEET);
  c.send({ type: "propose", name: "Mallory" });
  assert.equal((await c.waitClose()).code, 4003);
  const later = await join("QQQQQ2", "Ben");
  assert.equal((await later.waitClose()).code, 4004, "no room was made");
});

await check("the propose mark can't be forged by a client", async () => {
  const c = await new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBase}/shared/QQQQQ3`, { origin: MEET, headers: { "x-venn-propose": "1" } });
    ws.on("open", () => resolve(ws));
    ws.on("unexpected-response", (_q, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    ws.on("error", () => {});
  });
  const closed = new Promise((r) => c.on("close", (code) => r(code)));
  c.send(JSON.stringify({ type: "propose", name: "Mallory" }));
  assert.equal(await closed, 4003);
});

await check("a page that isn't a call (or isn't a supported one) can't open a shared layer", async () => {
  for (const origin of ["https://example.com", "https://meet.google.com.example.com"]) {
    await assert.rejects(client("/shared/new", origin), /HTTP 401/, origin);
  }
  for (const origin of ["https://teams.microsoft.com", "https://teams.live.com"]) {
    const { c } = await propose("Ana", origin);
    c.close();
  }
});

await check("a malformed address is refused", async () => {
  for (const path of ["/shared/abc", "/shared/ABCDE1", "/shared/ABCDEFG"]) {
    await assert.rejects(client(path, MEET), /HTTP 400/, path);
  }
});

await check("an oversized message closes the socket", async () => {
  const { c } = await propose("Ana");
  c.send({ type: "put", card: { id: "big", kind: "note", title: "x", text: "x".repeat(70 * 1024) } });
  assert.equal((await c.waitClose()).code, 4009);
});

await check("a room holds at most eight connections", async () => {
  const { c: a, room } = await propose("P0");
  const others = [];
  for (let i = 1; i < 8; i++) {
    const c = await join(room.room.code, `P${i}`);
    await c.waitFor((m) => m.type === "room");
    others.push(c);
  }
  const ninth = await join(room.room.code, "P8");
  assert.equal((await ninth.waitClose()).code, 4000);
  a.close(); others.forEach((c) => c.close());
});

await check("Realia lesson rooms still answer on the same relay", async () => {
  const c = await client("/room/new", MEET);
  c.send({ type: "join", code: "", create: true, packId: "a2-prepositions-place" });
  const st = await c.waitFor((m) => m.type === "state");
  assert.equal(st.yourRole, "teacher");
  assert.match((await c.waitFor((m) => m.type === "hosting")).code, /^L/, "lesson codes start with L");
  c.close();
});

console.log(results.join("\n"));
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
