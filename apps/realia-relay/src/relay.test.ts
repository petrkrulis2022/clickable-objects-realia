import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { loadValidPack, resolveItem, type ServerMessage } from "@realia/shared";

type StateMsg = Extract<ServerMessage, { type: "state" }>;
type VerdictMsg = Extract<ServerMessage, { type: "verdict" }>;
import { createRelay } from "./relay.js";

// End to end, over real sockets: a non-default pack is selected by
// the teacher, played by both sides, and appears in the report.

const PACKS = join(import.meta.dirname, "..", "packs");
const EXTENSION_ORIGIN = `chrome-extension://${"a".repeat(32)}`;

let tmp: string;
let relay: ReturnType<typeof createRelay>;
let base: string;
let wsUrl: string;

before(async () => {
  tmp = mkdtempSync(join(tmpdir(), "realia-relay-test-"));
  relay = createRelay({
    port: 0,
    dirs: { bundledPacks: PACKS, customPacks: join(tmp, "custom"), reports: join(tmp, "reports"), rooms: join(tmp, "rooms") },
    log: () => {},
    lostMs: 400, // the lost flag, shortened from 20s for the test
  });
  const port = await relay.listen();
  base = `http://localhost:${port}`;
  wsUrl = `ws://localhost:${port}`;
});

after(async () => {
  await relay.close();
  rmSync(tmp, { recursive: true, force: true });
});

/** A client that buffers everything it receives so a test can wait for a particular message. */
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
        if (left <= 0) throw new Error(`timed out; inbox: ${JSON.stringify(inbox).slice(0, 500)}`);
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, left);
          waiters.push(() => {
            clearTimeout(t);
            resolve();
          });
        });
      }
    },
  };
}

async function waitUntil(check: () => unknown, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("condition not met in time");
    await new Promise((r) => setTimeout(r, 20));
  }
}

test("a non-default pack is selected by the teacher, played by both sides, and appears in the report", async () => {
  const code = "PLAY01";
  const teacher = await client();
  teacher.send({ type: "join", code, packId: "demo-modals" });
  const tState = await teacher.waitFor<StateMsg>((m) => m.type === "state");
  assert.equal(tState.yourRole, "teacher");
  assert.deepEqual(tState.state.activity, { packId: "demo-modals", itemIndex: 0 });
  assert.ok(tState.state.objects["bin-forbidden"], "the room starts on the teacher's pack");

  // The student's own saved selection is ignored: they get the teacher's pack.
  const student = await client();
  student.send({ type: "join", code, packId: "a2-prepositions-place" });
  const sState = await student.waitFor<StateMsg>((m) => m.type === "state");
  assert.equal(sState.yourRole, "student");
  assert.equal(sState.state.activity?.packId, "demo-modals");

  // The student sorts one right and one wrong; the teacher sees the patches.
  student.send({ type: "move", id: "mustnt", pos: { x: 0.2, y: 0.4 } });
  student.send({ type: "drop", id: "mustnt", zoneId: "bin-forbidden" });
  const v1 = await student.waitFor<VerdictMsg>((m) => m.type === "verdict");
  assert.equal(v1.correct, true);
  await teacher.waitFor((m) => m.type === "patch" && m.changed.some((o) => o.id === "mustnt" && !o.heldBy));

  student.send({ type: "move", id: "dont-have-to", pos: { x: 0.2, y: 0.4 } });
  student.send({ type: "drop", id: "dont-have-to", zoneId: "bin-forbidden" });
  const v2 = await student.waitFor<VerdictMsg>((m) => m.type === "verdict");
  assert.equal(v2.correct, false);

  // The teacher moves on to the gap activity; both sides get it.
  teacher.send({ type: "setActivity", packId: "demo-modals", itemIndex: 1 });
  await student.waitFor((m) => m.type === "patch" && m.changed.some((o) => o.id === "gap-1"));

  teacher.ws.close();
  student.ws.close();
  await waitUntil(() => relay.reportTokenFor(code));

  const html = await (await fetch(`${base}/r/${code}/${relay.reportTokenFor(code)}`)).text();
  assert.match(html, /Where answers went wrong, worst first/);
  assert.match(html, /demo: forbidden/);
  assert.match(html, /<strong>don&#39;t have to<\/strong> → forbidden/);

  // Last lesson's results are read through the lesson's link, which only the teacher was given.
  const seed = (await (await fetch(`${base}${relay.linkFor("demo-modals")}/seed`)).json()) as { packId: string; code: string };
  assert.equal(seed.packId, "demo-modals");
  assert.equal(seed.code, code);
});

test("CORS: only the extension's own pages may call the relay — not Meet, not other websites", async () => {
  const fromExtension = await fetch(`${base}/packs`, { headers: { origin: EXTENSION_ORIGIN } });
  assert.equal(fromExtension.status, 200);
  assert.equal(fromExtension.headers.get("access-control-allow-origin"), EXTENSION_ORIGIN);

  // The content script plays from the WebSocket alone; a page on Meet can't read a pack (it holds every answer).
  const fromMeet = await fetch(`${base}/packs`, { headers: { origin: "https://meet.google.com" } });
  assert.equal(fromMeet.status, 403);
  assert.equal(fromMeet.headers.get("access-control-allow-origin"), null);

  const preflight = await fetch(`${base}/packs`, {
    method: "OPTIONS",
    headers: { origin: EXTENSION_ORIGIN, "access-control-request-method": "POST", "access-control-request-headers": "content-type" },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), EXTENSION_ORIGIN);
  assert.match(preflight.headers.get("access-control-allow-headers") ?? "", /content-type/);

  const fromElsewhere = await fetch(`${base}/packs`, { headers: { origin: "https://example.com" } });
  assert.equal(fromElsewhere.status, 403);
  assert.equal(fromElsewhere.headers.get("access-control-allow-origin"), null);
});

test("GET /packs lists the built-in lessons, and each is served normalised at its link", async () => {
  const { packs } = (await (await fetch(`${base}/packs`)).json()) as { packs: { id: string }[] };
  const ids = packs.map((p) => p.id);
  assert.ok(ids.includes("a2-prepositions-place") && ids.includes("demo-modals"));
  const legacy = (await (await fetch(`${base}${relay.linkFor("a2-prepositions-place")}`)).json()) as {
    items: { kind: string; pairs: unknown }[];
  };
  assert.equal(legacy.items[0].kind, "place");
  assert.deepEqual(legacy.items[0].pairs, [{ objectId: "keys", zoneId: "on_table" }]);
});

function postPack(body: unknown, contentType = "application/json") {
  return fetch(`${base}/packs`, { method: "POST", headers: { "content-type": contentType }, body: JSON.stringify(body) });
}

function demoPackWithId(id: string) {
  const pack = JSON.parse(readFileSync(join(PACKS, "demo-modals.json"), "utf8"));
  pack.id = id;
  return pack;
}

test("POST /packs refuses anything that is not a valid pack with mp3 audio", async () => {
  assert.equal((await postPack({ pack: demoPackWithId("x1") }, "text/plain")).status, 415, "JSON only");

  const invalid = demoPackWithId("x2");
  invalid.items[0].pairs = [];
  const r1 = await postPack({ pack: invalid });
  assert.equal(r1.status, 422);
  assert.ok(((await r1.json()) as { problems: string[] }).problems.some((p) => /zero pairs/.test(p)));

  const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]).toString("base64");
  const withImage = demoPackWithId("x3");
  withImage.cards[0].audio = { normal: "/packs/x3/audio/a-normal.mp3", slow: "/packs/x3/audio/a-slow.mp3" };
  const r2 = await postPack({ pack: withImage, audio: { "a-normal.mp3": jpegBytes, "a-slow.mp3": jpegBytes } });
  assert.equal(r2.status, 415, "an image posted as audio is refused");

  assert.equal((await postPack({ pack: demoPackWithId("demo-modals") })).status, 409, "a shipped pack cannot be replaced");
});

test("POST /packs stores an approved pack with its audio and plan, and serves them back", async () => {
  const mp3 = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(64)]).toString("base64");
  const pack = demoPackWithId("lesson-test-1");
  pack.cards[0].audio = { normal: "/packs/lesson-test-1/audio/c-obligation-normal.mp3", slow: "/packs/lesson-test-1/audio/c-obligation-slow.mp3" };
  const res = await postPack({
    pack,
    audio: { "c-obligation-normal.mp3": mp3, "c-obligation-slow.mp3": mp3 },
    plan: "# Plan\n\nAnswer key: …",
  });
  assert.equal(res.status, 200, await res.clone().text());
  const { link } = (await res.json()) as { link: string };
  assert.match(link, /^\/packs\/lesson-test-1\/[A-Za-z0-9_-]{16}$/, "the save returns the lesson's link");

  const audio = await fetch(`${base}/packs/lesson-test-1/audio/c-obligation-normal.mp3`);
  assert.equal(audio.status, 200);
  assert.equal(audio.headers.get("content-type"), "audio/mpeg");
  assert.equal(await (await fetch(`${base}${link}/plan`)).text(), "# Plan\n\nAnswer key: …");
  assert.equal((await fetch(`${base}/packs/lesson-test-1/plan`)).status, 404, "no plan without the link");
  assert.equal((await fetch(`${base}/packs/lesson-test-1/audio/..%2F..%2Flesson-test-1.json`)).status, 404);

  const missingAudio = demoPackWithId("lesson-test-2");
  missingAudio.cards[0].audio = { normal: "/packs/lesson-test-2/audio/nope-normal.mp3", slow: "/packs/lesson-test-2/audio/nope-slow.mp3" };
  assert.equal((await postPack({ pack: missingAudio })).status, 422, "a pack cannot point at audio that does not exist");
});

/** A socket that keeps every frame it receives, raw, exactly as it arrived. */
async function loggingClient() {
  const c = await client();
  const frames: string[] = [];
  c.ws.on("message", (raw) => frames.push(raw.toString()));
  return { ...c, frames };
}

test("no teacher-only object ever reaches the student, across a whole pack played end to end", async () => {
  const pack = loadValidPack(JSON.parse(readFileSync(join(PACKS, "demo-modals.json"), "utf8")));
  const legacy = loadValidPack(JSON.parse(readFileSync(join(PACKS, "a2-prepositions-place.json"), "utf8")));
  assert.ok(pack.items.some((i) => i.minutes !== undefined), "the pack must carry planned minutes for this test to mean anything");
  const resolved = pack.items.map((_, i) => resolveItem(pack, i).objects);
  const teacherOnly = new Set(resolved.flat().filter((o) => o.visibleTo !== "both" && !o.visibleTo.includes("student")).map((o) => o.id));
  const studentOnly = new Set(resolved.flat().filter((o) => o.visibleTo !== "both" && !o.visibleTo.includes("teacher")).map((o) => o.id));
  assert.ok(teacherOnly.size > 0 && studentOnly.size > 0, "the pack must contain private objects for this test to mean anything");

  const code = "LEAK01";
  const teacher = await loggingClient();
  teacher.send({ type: "join", code, packId: "demo-modals" });
  await teacher.waitFor((m) => m.type === "state");
  const student = await loggingClient();
  student.send({ type: "join", code });
  await student.waitFor((m) => m.type === "state");

  // Every item in turn, the student dropping a chip in each.
  for (let i = 0; i < pack.items.length; i++) {
    if (i > 0) {
      teacher.send({ type: "setActivity", packId: "demo-modals", itemIndex: i });
      await student.waitFor((m) => m.type === "patch" && m.changed.some((o) => o.id === resolved[i].find((x) => x.kind === "zone")!.id));
    }
    const { objectId, zoneId } = pack.items[i].pairs[0];
    student.send({ type: "move", id: objectId, pos: { x: 0.5, y: 0.5 } });
    student.send({ type: "drop", id: objectId, zoneId });
    await student.waitFor((m) => m.type === "verdict" && m.id === objectId);
  }
  // The infogap, last: one wrong placement, then all six right.
  const slots = pack.items[3].pairs;
  student.send({ type: "move", id: slots[0].objectId, pos: { x: 0.5, y: 0.5 } });
  student.send({ type: "drop", id: slots[0].objectId, zoneId: slots[1].zoneId });
  for (const p of slots) {
    student.send({ type: "move", id: p.objectId, pos: { x: 0.5, y: 0.5 } });
    student.send({ type: "drop", id: p.objectId, zoneId: p.zoneId });
  }
  await student.waitFor((m) => m.type === "complete");
  await teacher.waitFor((m) => m.type === "complete");

  // Switch packs mid-room, with both connected: the teacher's new key must still reach the teacher alone.
  teacher.send({ type: "setActivity", packId: "a2-prepositions-place", itemIndex: 0 });
  await teacher.waitFor((m) => m.type === "lesson");
  await student.waitFor((m) => m.type === "patch" && m.changed.some((o) => o.id === "on_table"));

  const objectIdsIn = (frame: string): string[] => {
    const m = JSON.parse(frame) as ServerMessage;
    if (m.type === "state") return Object.values(m.state.objects).map((o) => o.id);
    if (m.type === "patch") return [...m.changed.map((o) => o.id), ...m.removed];
    return [];
  };
  // No answer list, for any kind, ever reaches either socket: the relay judges drops.
  const answerList = /"accepts":\[(?!\])/;
  for (const frame of student.frames) {
    for (const id of objectIdsIn(frame)) assert.ok(!teacherOnly.has(id), `student received teacher-only "${id}": ${frame.slice(0, 200)}`);
    for (const id of teacherOnly) assert.ok(!frame.includes(`"${id}"`), `student frame mentions "${id}"`);
    assert.ok(!answerList.test(frame), `student received an answer list: ${frame.slice(0, 200)}`);
    assert.ok(!frame.includes('"type":"lesson"'), "student received the teacher's lesson and key");
    assert.ok(!frame.includes("→"), "student received an answer-key line");
    // The plan strip (prompt 14): no stage prompt and no planned time ever reaches the student.
    // A gap's text is excepted — it is on the stage for her to fill in.
    for (const item of [...pack.items, ...legacy.items].filter((i) => i.kind !== "gap")) {
      assert.ok(!frame.includes(JSON.stringify(item.prompt).slice(1, -1)), `student received the stage prompt "${item.prompt}"`);
    }
    assert.ok(!frame.includes('"minutes"'), `student received planned minutes: ${frame.slice(0, 200)}`);
  }
  for (const frame of teacher.frames) assert.ok(!answerList.test(frame), `teacher received an answer list: ${frame.slice(0, 200)}`);
  // The lesson's link goes to the teacher, never the student — by any frame.
  for (const id of ["demo-modals", "a2-prepositions-place"]) {
    const token = relay.linkFor(id).split("/").pop()!;
    assert.ok(student.frames.every((f) => !f.includes(token)), `the student received ${id}'s link`);
  }
  assert.ok(student.frames.every((f) => !f.includes('"link"')), "the student received a lesson link");
  assert.ok(teacher.frames.some((f) => f.includes(`"link":"${relay.linkFor("demo-modals")}"`)), "the teacher was given the link");
  // The teacher's key comes through the role filter instead: at join, and again when the pack changes.
  const lessons = teacher.frames.filter((f) => f.includes('"type":"lesson"'));
  assert.equal(lessons.length, 2);
  assert.ok(lessons[0].includes("must → [1]"));
  assert.ok(lessons[1].includes("keys → on_table"));
  assert.ok(lessons[0].includes('"minutes":5'), "the teacher's strip gets the planned minutes");
  const revealAt = teacher.frames.findIndex((f) => f.includes('"type":"complete"'));
  for (const frame of teacher.frames.slice(0, revealAt - 1)) {
    for (const id of studentOnly) assert.ok(!frame.includes(`"${id}"`), `teacher received student-only "${id}" before the reveal`);
  }
  assert.equal(student.frames.filter((f) => f.includes('"type":"complete"')).length, 1);
  assert.equal(teacher.frames.filter((f) => f.includes('"type":"complete"')).length, 1);

  teacher.ws.close();
  student.ws.close();
});

test("a lesson's file, plan and results are served only at its link — knowing the id is not enough", async () => {
  const saved = demoPackWithId("lesson-links-1");
  const res = await postPack({ pack: saved, audio: {}, plan: "# Plan" });
  const { link } = (await res.json()) as { link: string };
  const other = (await (await postPack({ pack: demoPackWithId("lesson-links-2") })).json()) as { link: string };
  const otherToken = other.link.split("/").pop()!;

  // The id alone, for a saved lesson and a built-in one: nothing.
  for (const id of ["lesson-links-1", "demo-modals", "a2-prepositions-place"]) {
    assert.equal((await fetch(`${base}/packs/${id}`)).status, 404, `/packs/${id} answered without a token`);
  }
  // A wrong token, and another lesson's token: the same 404 as a lesson that doesn't exist.
  assert.equal((await fetch(`${base}/packs/lesson-links-1/${"x".repeat(16)}`)).status, 404);
  assert.equal((await fetch(`${base}/packs/lesson-links-1/${otherToken}`)).status, 404);
  assert.equal((await fetch(`${base}/packs/lesson-links-1/${otherToken}/plan`)).status, 404);
  assert.equal((await fetch(`${base}/packs/lesson-links-1/${otherToken}/seed`)).status, 404);
  // The right token: the lesson.
  assert.equal((await fetch(`${base}${link}`)).status, 200);
  assert.equal(await (await fetch(`${base}${link}/plan`)).text(), "# Plan");
  // The old untokenised results route is gone.
  assert.equal((await fetch(`${base}/reports/latest-seed?packId=lesson-links-1`)).status, 404);

  // The lesson list carries ids and titles, never a link or a token.
  const listing = await (await fetch(`${base}/packs`)).text();
  assert.ok(!listing.includes(link.split("/").pop()!), "the list leaks a lesson's token");
  assert.ok(!listing.includes('"link":'), "the list carries a link field");
});

// --- Prompt 17: notes, slides, editing a saved lesson. ---

test("editing a saved lesson keeps its link; without the link's token nobody can save over it; a flagged lesson is refused", async () => {
  const first = await postPack({ pack: demoPackWithId("lesson-edit-1") });
  const { link } = (await first.json()) as { link: string };
  const token = link.split("/").pop()!;

  const edited = demoPackWithId("lesson-edit-1");
  edited.title = "Edited title";
  assert.equal((await postPack({ pack: edited })).status, 409, "no token: an existing lesson is not replaced");
  assert.equal((await postPack({ pack: edited, token: "x".repeat(16) })).status, 409, "a wrong token is refused");
  const res = await postPack({ pack: edited, token });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(((await res.json()) as { link: string }).link, link, "the same link after an edit");
  assert.equal(((await (await fetch(`${base}${link}`)).json()) as { title: string }).title, "Edited title");

  const flagged = demoPackWithId("lesson-edit-2");
  flagged.items[0].notes = [{ title: "Key", lines: ["1. → must ⚑ check"] }];
  const refused = await postPack({ pack: flagged });
  assert.equal(refused.status, 422);
  assert.ok(((await refused.json()) as { problems: string[] }).problems.some((p) => /⚑/.test(p)));
});

test("the 1 December lesson runs first stage to last, and its notes reach the teacher alone — by every route", async () => {
  const pack = loadValidPack(JSON.parse(readFileSync(join(PACKS, "conditionals-1-dec.json"), "utf8")));
  assert.ok(pack.items.every((i) => (i.notes ?? []).length > 0), "notes on every stage, or this test means nothing");
  // A line that is also on a slide is meant to be seen (an example both on her card and on the page).
  const slideText = pack.items.flatMap((i) => (i.slide ? [i.slide.heading, i.slide.subheading ?? "", ...i.slide.lines] : [])).join("\n");
  const noteLines = pack.items.flatMap((i) => (i.notes ?? []).flatMap((c) => c.lines)).filter((l) => l.length >= 24 && !slideText.includes(l));
  assert.ok(noteLines.length > 100);

  const code = "NOTES1";
  const teacher = await loggingClient();
  teacher.send({ type: "join", code, packId: "conditionals-1-dec" });
  await teacher.waitFor((m) => m.type === "lesson");
  const student = await loggingClient();
  student.send({ type: "join", code });
  await student.waitFor((m) => m.type === "state");

  // Through every stage, the way `n` does it.
  for (let i = 1; i < pack.items.length; i++) {
    teacher.send({ type: "setActivity", packId: "conditionals-1-dec", itemIndex: i });
    await student.waitFor((m) => m.type === "patch");
  }

  // Slides reach the student — that is their job.
  for (const slide of pack.items.filter((i) => i.kind === "slide")) {
    assert.ok(student.frames.some((f) => f.includes(JSON.stringify(slide.slide!.heading))), `the student never saw "${slide.slide!.heading}"`);
  }
  // Notes never do: no line, no card title, no field, no flag.
  for (const frame of student.frames) {
    assert.ok(!frame.includes('"notes"'), `student received notes: ${frame.slice(0, 200)}`);
    assert.ok(!frame.includes("⚑"));
    for (const line of noteLines) assert.ok(!frame.includes(JSON.stringify(line).slice(1, -1)), `student received a note line: ${line.slice(0, 60)}`);
  }
  const lesson = teacher.frames.find((f) => f.includes('"type":"lesson"'))!;
  assert.ok(lesson.includes(JSON.stringify(pack.items[0].notes![1].lines[0]).slice(1, -1)), "the teacher's panel gets the notes");

  // HTTP: the lesson list carries titles, never notes; the file itself is behind the teacher's link.
  const listing = await (await fetch(`${base}/packs`)).text();
  for (const line of noteLines) assert.ok(!listing.includes(JSON.stringify(line).slice(1, -1)), "the lesson list leaks a note");
  assert.equal((await fetch(`${base}/packs/conditionals-1-dec`)).status, 404);

  teacher.ws.close();
  student.ws.close();
});

// --- Prompt 15: the lost button. ---

test("the lost button: the teacher's edge glows at once and fades on time; the student sees nothing either way; nothing is counted", async () => {
  const code = "QBTN01"; // not "LOST…": the seed carries the room code
  const teacher = await loggingClient();
  teacher.send({ type: "join", code, packId: "demo-modals" });
  await teacher.waitFor((m) => m.type === "lesson");
  const student = await loggingClient();
  student.send({ type: "join", code });
  await student.waitFor((m) => m.type === "state");
  await new Promise((r) => setTimeout(r, 50));
  const studentFramesBefore = student.frames.length;

  teacher.send({ type: "lost" }); // only the student has the button
  await new Promise((r) => setTimeout(r, 80));
  assert.ok(!teacher.frames.some((f) => f.includes('"lost":true')), "a teacher's 'lost' is ignored");

  const tapped = Date.now();
  student.send({ type: "lost" });
  await teacher.waitFor((m) => m.type === "patch" && m.lost === true);
  assert.ok(Date.now() - tapped < 300, "the edge glows within 300ms");
  student.send({ type: "lost" }); // again, while it is on: nothing
  await teacher.waitFor((m) => m.type === "patch" && m.lost === false, 2000);
  const elapsed = Date.now() - tapped;
  assert.ok(elapsed >= 380, `it fades on time, not early (${elapsed}ms)`);
  assert.equal(teacher.frames.filter((f) => f.includes('"lost":true')).length, 1, "a second tap while on does nothing");

  // The student's own screen: not one frame because of her tap, and no flag in anything she was sent.
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(student.frames.length, studentFramesBefore, "the student received something because of her tap");
  assert.ok(student.frames.every((f) => !f.includes('"lost"')));

  teacher.ws.close();
  student.ws.close();
  await waitUntil(() => relay.reportTokenFor(code));
  // Logged like everything else…
  const log = readdirSync(join(tmp, "rooms"))
    .filter((f) => f.includes(code))
    .map((f) => readFileSync(join(tmp, "rooms", f), "utf8"))
    .join("");
  assert.equal(log.match(/"type":"lost","phase":"on"/g)?.length, 1);
  assert.equal(log.match(/"type":"lost","phase":"off"/g)?.length, 1);
  // …and never surfaced: not in the report, not in the seed.
  const html = await (await fetch(`${base}/r/${code}/${relay.reportTokenFor(code)}`)).text();
  assert.ok(!/lost/i.test(html), "the report mentions the lost button");
  const seed = await (await fetch(`${base}${relay.linkFor("demo-modals")}/seed`)).text();
  assert.ok(!/lost/i.test(seed), "the seed mentions the lost button");
});
