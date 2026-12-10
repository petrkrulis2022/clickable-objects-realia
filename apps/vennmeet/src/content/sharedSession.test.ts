import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { startSharedSession, type SharedSessionCallbacks } from "./sharedSession";

/** A socket the test plays the relay for. */
class FakeSocket extends EventTarget {
  static OPEN = 1;
  static made: FakeSocket[] = [];
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  constructor(readonly url: string) {
    super();
    FakeSocket.made.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    if (this.readyState === 3) return;
    this.relayCloses(1000);
  }
  relayOpens() {
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }
  relaySends(msg: unknown) {
    this.dispatchEvent(Object.assign(new Event("message"), { data: JSON.stringify(msg) }));
  }
  relayCloses(code: number) {
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event("close"), { code }));
  }
}

const BASE = "wss://relay.test";
const flush = () => new Promise((r) => setImmediate(r));
const room = (code: string) => ({ type: "room", room: { code, rev: 0, cards: {}, present: [{ name: "Ana", joinedAt: "" }] }, you: "Ana" });

function calls() {
  const seen: string[] = [];
  const cb: SharedSessionCallbacks = {
    onRoom: (r) => seen.push(`room ${r.code}`),
    onPatch: () => seen.push("patch"),
    onPresent: () => seen.push("present"),
    onDisconnected: () => seen.push("disconnected"),
    onRoomLost: () => seen.push("lost"),
    onRoomFull: () => seen.push("full"),
  };
  return { seen, cb };
}

async function start(initial: { type: "propose" } | { type: "join"; code: string }, cb: SharedSessionCallbacks) {
  const session = startSharedSession("Ana", initial, cb, { WebSocket: FakeSocket as unknown as typeof WebSocket, relayBase: async () => BASE });
  await flush();
  return session;
}

beforeEach(() => {
  FakeSocket.made = [];
  mock.timers.enable({ apis: ["setTimeout"] });
});
afterEach(() => mock.timers.reset());

test("propose opens /shared/new and asks for a room", async () => {
  const { cb } = calls();
  await start({ type: "propose" }, cb);
  assert.equal(FakeSocket.made.length, 1);
  assert.equal(FakeSocket.made[0].url, `${BASE}/shared/new`);
  FakeSocket.made[0].relayOpens();
  assert.deepEqual(FakeSocket.made[0].sent, [{ type: "propose", name: "Ana" }]);
});

test("join opens the room's own address and names the code", async () => {
  const { cb } = calls();
  await start({ type: "join", code: "XYZ234" }, cb);
  assert.equal(FakeSocket.made[0].url, `${BASE}/shared/XYZ234`);
  FakeSocket.made[0].relayOpens();
  assert.deepEqual(FakeSocket.made[0].sent, [{ type: "join", code: "XYZ234", name: "Ana" }]);
});

test("after a proposed room exists, a reconnect rejoins it by code instead of proposing a new one", async () => {
  const { seen, cb } = calls();
  await start({ type: "propose" }, cb);
  const first = FakeSocket.made[0];
  first.relayOpens();
  first.relaySends(room("ABC234"));
  first.relayCloses(1006);
  assert.deepEqual(seen, ["room ABC234", "disconnected"]);
  mock.timers.tick(500);
  await flush();
  const second = FakeSocket.made[1];
  assert.equal(second.url, `${BASE}/shared/ABC234`);
  second.relayOpens();
  assert.deepEqual(second.sent, [{ type: "join", code: "ABC234", name: "Ana" }]);
});

test("a room that no longer exists is reported", async () => {
  const { seen, cb } = calls();
  await start({ type: "join", code: "GONE22" }, cb);
  FakeSocket.made[0].relayOpens();
  FakeSocket.made[0].relayCloses(4004);
  assert.deepEqual(seen, ["lost", "disconnected"]);
});

test("if the relay's new code was already taken, the next attempt proposes again", async () => {
  const { cb } = calls();
  await start({ type: "propose" }, cb);
  FakeSocket.made[0].relayOpens();
  FakeSocket.made[0].relayCloses(4409);
  mock.timers.tick(500);
  await flush();
  assert.equal(FakeSocket.made[1].url, `${BASE}/shared/new`);
});

test("a full room is reported once and not retried", async () => {
  const { seen, cb } = calls();
  await start({ type: "join", code: "FULL22" }, cb);
  FakeSocket.made[0].relayOpens();
  FakeSocket.made[0].relayCloses(4000);
  mock.timers.tick(10_000);
  await flush();
  assert.deepEqual(seen, ["full"]);
  assert.equal(FakeSocket.made.length, 1);
});

test("leaving says so, closes the socket, and never reconnects", async () => {
  const { cb } = calls();
  const session = await start({ type: "propose" }, cb);
  const s = FakeSocket.made[0];
  s.relayOpens();
  s.relaySends(room("ABC234"));
  session.destroy();
  assert.deepEqual(s.sent.at(-1), { type: "leave" });
  assert.equal(s.readyState, 3);
  mock.timers.tick(10_000);
  await flush();
  assert.equal(FakeSocket.made.length, 1);
});

test("leaving before the relay address is read opens no socket at all", async () => {
  const { cb } = calls();
  let release!: (base: string) => void;
  const session = startSharedSession("Ana", { type: "propose" }, cb, {
    WebSocket: FakeSocket as unknown as typeof WebSocket,
    relayBase: () => new Promise((r) => (release = r)),
  });
  session.destroy();
  release(BASE);
  await flush();
  assert.equal(FakeSocket.made.length, 0);
});
