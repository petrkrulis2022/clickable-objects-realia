import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { LESSON_CODE_RE, type ServerMessage } from "@realia/shared";
import { createRelay } from "./relay.js";

// Roles come from the room, never from the person: whoever creates the room is the teacher, whoever joins with
// the code is the student, and only the creator's host key gives the teacher's seat back.

const PACKS = join(import.meta.dirname, "..", "packs");
let tmp: string;
let relay: ReturnType<typeof createRelay>;
let wsUrl: string;

before(async () => {
  tmp = mkdtempSync(join(tmpdir(), "realia-roles-test-"));
  relay = createRelay({
    port: 0,
    dirs: { bundledPacks: PACKS, customPacks: join(tmp, "custom"), reports: join(tmp, "reports"), rooms: join(tmp, "rooms") },
    log: () => {},
  });
  wsUrl = `ws://localhost:${await relay.listen()}`;
});

after(async () => {
  await relay.close();
  rmSync(tmp, { recursive: true, force: true });
});

async function client() {
  const ws = new WebSocket(wsUrl);
  const inbox: ServerMessage[] = [];
  const waiters: Array<() => void> = [];
  ws.on("message", (raw) => {
    inbox.push(JSON.parse(raw.toString()));
    waiters.splice(0).forEach((w) => w());
  });
  await new Promise((resolve) => ws.once("open", resolve));
  return {
    ws,
    send: (m: unknown) => ws.send(JSON.stringify(m)),
    async waitFor<T extends ServerMessage>(pred: (m: ServerMessage) => boolean, timeoutMs = 2000): Promise<T> {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const i = inbox.findIndex(pred);
        if (i >= 0) return inbox.splice(i, 1)[0] as T;
        const left = deadline - Date.now();
        if (left <= 0) throw new Error(`timed out; got ${JSON.stringify(inbox).slice(0, 200)}`);
        await new Promise<void>((r) => {
          const t = setTimeout(r, left);
          waiters.push(() => (clearTimeout(t), r()));
        });
      }
    },
    has: (pred: (m: ServerMessage) => boolean) => inbox.some(pred),
    close: () => ws.close(),
  };
}

type State = Extract<ServerMessage, { type: "state" }>;
type Hosting = Extract<ServerMessage, { type: "hosting" }>;

test("create: the relay picks a lesson code, the creator is the teacher and gets a host key", async () => {
  const host = await client();
  host.send({ type: "join", code: "", create: true, packId: "a2-prepositions-place" });
  const st = await host.waitFor<State>((m) => m.type === "state");
  const hosting = await host.waitFor<Hosting>((m) => m.type === "hosting");
  assert.equal(st.yourRole, "teacher");
  assert.match(hosting.code, LESSON_CODE_RE);
  assert.equal(st.state.code, hosting.code);
  assert.ok(hosting.hostKey.length >= 20);
  await host.waitFor((m) => m.type === "lesson");
  host.close();
});

test("whoever joins with the code is the student, never told the host key, never sent the lesson", async () => {
  const host = await client();
  host.send({ type: "join", code: "", create: true });
  const { code } = await host.waitFor<Hosting>((m) => m.type === "hosting");
  const guest = await client();
  guest.send({ type: "join", code });
  const st = await guest.waitFor<State>((m) => m.type === "state");
  assert.equal(st.yourRole, "student");
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(!guest.has((m) => m.type === "hosting" || m.type === "lesson"));
  host.close();
  guest.close();
});

test("after a drop, the host key gives the teacher's seat back; a wrong key doesn't", async () => {
  const host = await client();
  host.send({ type: "join", code: "", create: true });
  const { code, hostKey } = await host.waitFor<Hosting>((m) => m.type === "hosting");
  const guest = await client();
  guest.send({ type: "join", code });
  await guest.waitFor((m) => m.type === "state");
  host.close();
  await new Promise((r) => setTimeout(r, 150));

  const impostor = await client();
  impostor.send({ type: "join", code, hostKey: "not-the-key" });
  const closed = await new Promise<number>((r) => impostor.ws.once("close", (c) => r(c)));
  assert.equal(closed, 4000, "the wrong key gets no seat: the student's is taken and the teacher's isn't theirs");

  const back = await client();
  back.send({ type: "join", code, hostKey });
  const st = await back.waitFor<State>((m) => m.type === "state");
  assert.equal(st.yourRole, "teacher");
  await back.waitFor((m) => m.type === "lesson");
  back.close();
  guest.close();
});
