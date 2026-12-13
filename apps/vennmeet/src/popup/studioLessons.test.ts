import { test } from "node:test";
import assert from "node:assert/strict";
import { DeckImportError, type Deck } from "@vennmeet/shared";
import { fetchStudioLesson, fetchStudioLessons, importStudioLesson, lessonsToOffer } from "./studioLessons";

const RELAY = "https://relay.vennmeet.dev";
const KEY = "vmk_test";
const LESSON_DECK = {
  name: "Jana · Simple or continuous?",
  template: "studio-lesson",
  visibility: "private",
  sections: [{ title: "Plán", cards: [{ kind: "checklist", title: "Kroky · 60 min", items: [{ text: "Rozehřátí · 5 min", done: false }] }] }],
};

function fakeFetch(answer: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return answer(String(url), init);
  }) as typeof fetch;
  return { f, calls };
}

test("the list comes from the relay with the teacher's key as Bearer; odd entries are left out", async () => {
  const { f, calls } = fakeFetch(() =>
    Response.json({ lessons: [{ id: "abc234defghj", title: "Jana · Simple", created: "2026-12-13T10:00:00Z" }, { id: "../x", title: "bad", created: "" }, null] }),
  );
  const res = await fetchStudioLessons(RELAY, KEY, f);
  assert.deepEqual(res, { ok: true, lessons: [{ id: "abc234defghj", title: "Jana · Simple", created: "2026-12-13T10:00:00Z" }] });
  assert.equal(calls[0].url, "https://relay.vennmeet.dev/studio/lessons");
  assert.equal(new Headers(calls[0].init?.headers).get("authorization"), "Bearer vmk_test");
  assert.deepEqual(await fetchStudioLessons(RELAY, KEY, fakeFetch(() => new Response("", { status: 401 })).f), { ok: false, reason: "key" });
  assert.deepEqual(await fetchStudioLessons(RELAY, KEY, fakeFetch(() => new Response("", { status: 500 })).f), { ok: false, reason: "server" });
  assert.deepEqual(await fetchStudioLessons(RELAY, KEY, fakeFetch(() => Promise.reject(new TypeError("offline"))).f), { ok: false, reason: "network" });
});

test("choosing a lesson imports its deck once, through the shared validator, as a private deck marked with the lesson", () => {
  let n = 0;
  const first = importStudioLesson({ id: "abc234defghj", deck: { ...LESSON_DECK, extra: "x" } }, {}, () => `id${++n}`);
  assert.equal(first.added, true);
  const deck = first.decks[first.id];
  assert.equal(deck.studioLessonId, "abc234defghj");
  assert.equal(deck.visibility, "private");
  assert.equal(deck.name, LESSON_DECK.name);
  assert.ok(!("extra" in deck));
  // The same lesson again: no second copy, the first one is chosen.
  const again = importStudioLesson({ id: "abc234defghj", deck: LESSON_DECK }, first.decks);
  assert.deepEqual(again, { decks: first.decks, id: first.id, added: false });
  assert.deepEqual(lessonsToOffer([{ id: "abc234defghj", title: "t", created: "c" }, { id: "zzz234defghj", title: "u", created: "c" }], first.decks), [{ id: "zzz234defghj", title: "u", created: "c" }]);
});

test("a lesson whose deck doesn't pass is refused, and nothing is added", () => {
  const decks: Record<string, Deck> = {};
  assert.throws(() => importStudioLesson({ id: "abc234defghj", deck: { name: "x", sections: [{ title: "A", cards: [{ kind: "slide" }] }] } }, decks), DeckImportError);
  assert.throws(() => importStudioLesson({ id: "abc234defghj", deck: { ...LESSON_DECK, visibility: "shared" } }, decks), /aren't a private deck/);
  assert.deepEqual(decks, {});
});

test("one lesson: its deck, or a plain reason", async () => {
  const ok = fakeFetch(() => Response.json({ id: "abc234defghj", title: "T", created: "c", deck: LESSON_DECK }));
  assert.deepEqual(await fetchStudioLesson(RELAY, KEY, "abc234defghj", ok.f), { id: "abc234defghj", title: "T", deck: LESSON_DECK });
  assert.equal(ok.calls[0].url, "https://relay.vennmeet.dev/studio/lessons/abc234defghj");
  await assert.rejects(fetchStudioLesson(RELAY, KEY, "abc234defghj", fakeFetch(() => new Response("", { status: 404 })).f), /isn't in your studio any more/);
  await assert.rejects(fetchStudioLesson(RELAY, KEY, "abc234defghj", fakeFetch(() => Promise.reject(new TypeError("x"))).f), /Couldn't reach/);
});
