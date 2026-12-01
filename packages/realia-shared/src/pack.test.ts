import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  binCapacity,
  countFlags,
  describeFlags,
  FLAG_CHECK,
  FLAG_NOT_IN_PDF,
  noteSegments,
  unbalancedLines,
  correctDropText,
  teacherLesson,
  gapTextId,
  loadValidPack,
  normalizePack,
  PackValidationError,
  resolveItem,
  snapPosition,
  validatePack,
  zoneCapacity,
  type LessonPack,
  type StageObject,
  type Zone,
} from "./index.js";

const HERE = import.meta.dirname;
const BUNDLED_PACKS = join(HERE, "..", "..", "..", "apps", "realia-relay", "packs");

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

const legacyRaw = () => readJson(join(BUNDLED_PACKS, "a2-prepositions-place.json"));
const demoRaw = () => readJson(join(BUNDLED_PACKS, "demo-modals.json"));

function zonesOf(objects: StageObject[]): Zone[] {
  return objects.filter((o): o is Zone => o.kind === "zone");
}

// --- The shipped lesson must be untouched. ---

test("the shipped a2-prepositions-place pack resolves byte-identically to the pre-change capture", () => {
  const pack = loadValidPack(legacyRaw());
  const resolved = pack.items.map((_, i) => resolveItem(pack, i));
  const golden = readFileSync(join(HERE, "..", "test-fixtures", "a2-prepositions-place.resolved.golden.json"), "utf8");
  assert.equal(JSON.stringify(resolved, null, 2) + "\n", golden);
});

test("the original on-disk format normalises to place items with one pair each", () => {
  const pack = normalizePack(legacyRaw());
  assert.equal(pack.items.length, 10);
  assert.deepEqual(pack.items[0], {
    id: "item-1",
    kind: "place",
    prompt: "Put the keys on the table.",
    pairs: [{ objectId: "keys", zoneId: "on_table" }],
    backdrop: "livingroom",
  });
  assert.equal(pack.zones[0].label, "on_table", "an unlabelled original zone keeps its id as its label");
});

// --- The new kinds load and lay out. ---

test("a hand-written pack with sort, gap and match items is valid", () => {
  assert.deepEqual(validatePack(normalizePack(demoRaw())), []);
});

test("sort: one bin accepts several objects", () => {
  const pack = loadValidPack(demoRaw());
  const { objects } = resolveItem(pack, 0);
  const forbidden = zonesOf(objects).find((z) => z.id === "bin-forbidden")!;
  assert.deepEqual(forbidden.accepts, ["mustnt", "cant"]);
  assert.equal(forbidden.variant, "bin");
  assert.equal(forbidden.label, "forbidden");
});

test("gap: an object can be correct in more than one zone, and the text is displayed", () => {
  const pack = loadValidPack(demoRaw());
  const { objects } = resolveItem(pack, 1);
  const zones = zonesOf(objects);
  assert.ok(zones.find((z) => z.id === "gap-1")!.accepts.includes("must"));
  assert.ok(zones.find((z) => z.id === "gap-4")!.accepts.includes("must"));
  const text = objects.find((o) => o.id === gapTextId(pack.items[1]))!;
  assert.equal(text.kind, "text");
  assert.match(text.label, /\[1\]/);
  assert.ok(zones.every((z) => z.variant === "slot"));
});

test("match: every zone accepts exactly its one object", () => {
  const pack = loadValidPack(demoRaw());
  const zones = zonesOf(resolveItem(pack, 2).objects);
  assert.equal(zones.length, 3);
  assert.ok(zones.every((z) => z.accepts.length === 1));
});

test("generalised items show only their own objects as chips, plus the reveal cards", () => {
  const pack = loadValidPack(demoRaw());
  const { objects } = resolveItem(pack, 2);
  const chips = objects.filter((o) => o.kind === "draggable");
  assert.deepEqual(chips.map((c) => c.id).sort(), ["advice-lie-down", "advice-run", "advice-umbrella"]);
  assert.ok(chips.every((c) => c.variant === "chip"));
  assert.equal(objects.filter((o) => o.kind === "card").length, 2);
  assert.equal(objects.filter((o) => o.kind === "label").length, 0, "no scenery outside place items");
});

test("a silent card resolves with audio null; an original card keeps its bundled files", () => {
  const demo = loadValidPack(demoRaw());
  const card = resolveItem(demo, 0).objects.find((o) => o.kind === "card") as { audio: unknown };
  assert.equal(card.audio, null);
  const legacy = loadValidPack(legacyRaw());
  const keys = resolveItem(legacy, 0).objects.find((o) => o.id === "c_keys") as { audio: unknown };
  assert.deepEqual(keys.audio, { normal: "audio/keys-normal.mp3", slow: "audio/keys-slow.mp3" });
});

// --- Snapping. ---

test("bin slots are distinct and stay inside the bin", () => {
  const pack = loadValidPack(demoRaw());
  const { objects } = resolveItem(pack, 0);
  const bin = zonesOf(objects)[0];
  const chip = objects.find((o) => o.kind === "draggable")!;
  const capacity = zoneCapacity(bin, chip.size);
  assert.ok(capacity >= 2);
  const slots = Array.from({ length: capacity }, (_, i) => snapPosition(bin, chip, i));
  assert.equal(new Set(slots.map((s) => `${s.x},${s.y}`)).size, capacity);
  for (const s of slots) {
    assert.ok(s.x >= bin.pos.x && s.x + chip.size.w <= bin.pos.x + bin.size.w + 1e-9);
    assert.ok(s.y >= bin.pos.y && s.y + chip.size.h <= bin.pos.y + bin.size.h + 1e-9);
  }
});

test("an original place zone still snaps to its centre", () => {
  const pack = loadValidPack(legacyRaw());
  const { objects } = resolveItem(pack, 0);
  const zone = zonesOf(objects)[0];
  const keys = objects.find((o) => o.id === "keys")!;
  assert.deepEqual(snapPosition(zone, keys, 0), {
    x: zone.pos.x + zone.size.w / 2 - keys.size.w / 2,
    y: zone.pos.y + zone.size.h / 2 - keys.size.h / 2,
  });
  assert.equal(zoneCapacity(zone, keys.size), Number.POSITIVE_INFINITY);
});

// --- Strict validation: each rule fails on its own. ---

function demo(): LessonPack {
  return normalizePack(demoRaw());
}

function expectProblem(pack: LessonPack, pattern: RegExp) {
  const problems = validatePack(pack);
  assert.ok(problems.some((p) => pattern.test(p)), `expected a problem matching ${pattern}, got: ${JSON.stringify(problems)}`);
}

test("rejects a pair naming an object that does not exist", () => {
  const p = demo();
  p.items[0].pairs.push({ objectId: "nope", zoneId: "bin-forbidden" });
  expectProblem(p, /unknown object "nope"/);
});

test("rejects a pair naming a zone that does not exist", () => {
  const p = demo();
  p.items[0].pairs.push({ objectId: "mustnt", zoneId: "nope" });
  expectProblem(p, /unknown zone "nope"/);
});

test("rejects an item with zero pairs", () => {
  const p = demo();
  p.items[2].pairs = [];
  expectProblem(p, /zero pairs/);
});

test("rejects an empty prompt", () => {
  const p = demo();
  p.items[0].prompt = "  ";
  expectProblem(p, /prompt is empty/);
});

test("rejects more than 8 objects in one item", () => {
  const p = demo();
  for (let i = 0; i < 9; i++) {
    p.draggables.push({ id: `extra-${i}`, label: `x${i}` });
    p.items[0].pairs.push({ objectId: `extra-${i}`, zoneId: "bin-necessary" });
  }
  expectProblem(p, /at most 8/);
});

test("rejects more than 6 zones in one item", () => {
  const p = demo();
  for (let i = 0; i < 6; i++) {
    p.zones.push({ id: `bin-extra-${i}`, label: `bin ${i}` });
    p.items[0].pairs.push({ objectId: "must", zoneId: `bin-extra-${i}` });
  }
  expectProblem(p, /at most 6/);
});

test("rejects a position outside the stage", () => {
  const p = demo();
  p.zones.find((z) => z.id === "bin-forbidden")!.pos = { x: 0.9, y: 0.2 };
  p.zones.find((z) => z.id === "bin-forbidden")!.size = { w: 0.3, h: 0.2 };
  expectProblem(p, /outside the stage/);
});

test("rejects zones that overlap", () => {
  const p = demo();
  const a = p.zones.find((z) => z.id === "match-headache")!;
  const b = p.zones.find((z) => z.id === "match-rain")!;
  a.pos = { x: 0.1, y: 0.2 };
  a.size = { w: 0.3, h: 0.25 };
  b.pos = { x: 0.2, y: 0.25 };
  b.size = { w: 0.3, h: 0.25 };
  expectProblem(p, /overlap/);
});

test("rejects a match that is not one-to-one", () => {
  const p = demo();
  p.items[2].pairs.push({ objectId: "advice-run", zoneId: "match-rain" });
  expectProblem(p, /exactly once/);
});

test("rejects a sort with a single bin", () => {
  const p = demo();
  p.items[0].pairs = p.items[0].pairs.filter((x) => x.zoneId === "bin-forbidden");
  expectProblem(p, /fewer than two bins/);
});

test("rejects gap text that does not show one of its gaps", () => {
  const p = demo();
  p.items[1].prompt = p.items[1].prompt.replace("[3]", "___");
  expectProblem(p, /does not show gap \[3\]/);
});

test("rejects a bin that cannot hold all the objects that belong in it", () => {
  const p = demo();
  // Six bins make each bin one chip wide and four tall; five chips into one bin cannot fit.
  for (let i = 0; i < 3; i++) p.zones.push({ id: `bin-more-${i}`, label: `more ${i}` });
  p.items[0].pairs = [
    ...["mustnt", "cant", "dont-have-to", "neednt", "must"].map((o) => ({ objectId: o, zoneId: "bin-forbidden" })),
    { objectId: "have-to", zoneId: "bin-necessary" },
    { objectId: "must-2", zoneId: "bin-not-necessary" },
    ...[0, 1, 2].map((i) => ({ objectId: "have-to", zoneId: `bin-more-${i}` })),
  ];
  expectProblem(p, /holds \d+ objects but 5 belong/);
});

test("rejects a backdrop that is not an image bundled with the extension", () => {
  const p = demo();
  p.backdrops.page = { src: "https://example.com/coursebook-page.jpg", fit: "cover" };
  expectProblem(p, /bundled with the extension/);
});

test("rejects embedded image data anywhere in the pack's text", () => {
  const p = demo();
  p.draggables[0].label = "data:image/jpeg;base64,/9j/4AAQ";
  expectProblem(p, /embedded data/);
});

test("rejects unsafe ids and audio paths that escape the pack's directory", () => {
  const p = demo();
  p.id = "../etc";
  expectProblem(p, /not a safe id/);
  const q = demo();
  q.cards[0].audio = { normal: "/packs/demo-modals/audio/../../x.mp3", slow: "/packs/demo-modals/audio/a.mp3" };
  expectProblem(q, /audio path .* is not allowed/);
});

test("rejects an id shared by two stage objects", () => {
  const p = demo();
  p.cards[0].id = "mustnt";
  expectProblem(p, /used by both/);
});

test("rejects a sort or gap that tries to use an anchored place zone", () => {
  const p = normalizePack(legacyRaw());
  p.items.push({ id: "bad", kind: "sort", prompt: "x", pairs: [
    { objectId: "keys", zoneId: "on_table" },
    { objectId: "ball", zoneId: "under_table" },
  ] });
  expectProblem(p, /place only/);
});

test("loadValidPack throws with every problem listed", () => {
  const p = demo() as unknown as Record<string, unknown>;
  p.items = [];
  assert.throws(() => loadValidPack(p), (err: unknown) => err instanceof PackValidationError && err.problems.includes("pack has no activities"));
});

test("a true/false sort of sentence-long statements gets wide chips that still fit their bins", () => {
  const p = demo();
  const statements = [
    "You can use must in most questions about rules.",
    "Ought is followed by to, but should is not.",
    "Had better is about general, everyday advice.",
    "Don't have to and mustn't mean the same thing.",
  ];
  statements.forEach((label, i) => p.draggables.push({ id: `tf-${i}`, label }));
  p.zones.push({ id: "bin-true", label: "true" }, { id: "bin-false", label: "false" });
  p.items.push({
    id: "tf",
    kind: "sort",
    prompt: "True or false?",
    pairs: [
      { objectId: "tf-0", zoneId: "bin-false" },
      { objectId: "tf-1", zoneId: "bin-true" },
      { objectId: "tf-2", zoneId: "bin-false" },
      { objectId: "tf-3", zoneId: "bin-false" },
    ],
  });
  assert.deepEqual(validatePack(p), []);
  const chip = resolveItem(p, p.items.length - 1).objects.find((o) => o.kind === "draggable")!;
  assert.equal(chip.size.w, 0.3, "sentence-long labels get the widest chip");
});

// --- Distractors. ---

test("gap distractors are shown as chips, accepted by no zone, and mixed in among the answers", () => {
  const pack = loadValidPack(demoRaw());
  const { objects } = resolveItem(pack, 1);
  const chipIds = objects.filter((o) => o.kind === "draggable").map((o) => o.id);
  assert.ok(chipIds.includes("must-to") && chipIds.includes("dont-must"));
  assert.ok(zonesOf(objects).every((z) => !z.accepts.includes("must-to") && !z.accepts.includes("dont-must")));
  assert.notDeepEqual(chipIds.slice(-2).sort(), ["dont-must", "must-to"], "distractors aren't parked at the end");
  assert.deepEqual(resolveItem(pack, 1).objects.map((o) => o.id), objects.map((o) => o.id), "same order every time");
});

test("rejects a gap activity without at least two distractors", () => {
  const p = demo();
  p.items[1].distractors = ["must-to"];
  expectProblem(p, /needs at least two distractors/);
});

test("rejects a distractor that is also an answer, or reads the same as one", () => {
  const p = demo();
  p.items[1].distractors = ["must-to", "must"];
  expectProblem(p, /both an answer and a distractor/);
  const q = demo();
  q.draggables.push({ id: "must-3", label: "Must" });
  q.items[1].distractors = ["must-to", "must-3"];
  expectProblem(q, /reads the same as a correct answer/);
});

test("rejects an unknown distractor, and distractors on a sort", () => {
  const p = demo();
  p.items[1].distractors = ["must-to", "ghost"];
  expectProblem(p, /unknown distractor "ghost"/);
  const q = demo();
  q.items[0].distractors = ["must-to"];
  expectProblem(q, /sort activity and can't have distractors/);
});

test("distractors count towards the 8-object limit", () => {
  const p = demo();
  for (let i = 0; i < 5; i++) p.draggables.push({ id: `wrong-${i}`, label: `wrong ${i}` });
  p.items[1].distractors = ["must-to", "dont-must", ...[0, 1, 2, 3, 4].map((i) => `wrong-${i}`)];
  expectProblem(p, /at most 8/);
});

// --- Infogap: two private sets, one shared set of zones. ---

const INFOGAP = 3; // the demo pack's timetable

test("infogap: the student's objects are the student's alone, the teacher's sit in their zones, the zones are shared", () => {
  const pack = loadValidPack(demoRaw());
  const { objects } = resolveItem(pack, INFOGAP);
  const student = objects.filter((o) => o.id.startsWith("st-"));
  const teacher = objects.filter((o) => o.id.startsWith("ref-"));
  assert.equal(student.length, 6);
  assert.equal(teacher.length, 6);
  assert.ok(student.every((o) => JSON.stringify(o.visibleTo) === '["student"]' && JSON.stringify(o.draggableBy) === '["student"]'));
  assert.ok(teacher.every((o) => JSON.stringify(o.visibleTo) === '["teacher"]' && JSON.stringify(o.draggableBy) === "[]"));
  const zones = zonesOf(objects);
  assert.ok(zones.length === 6 && zones.every((z) => z.visibleTo === "both"));
  // Each teacher object is placed inside its zone: the filled timetable.
  for (const r of pack.items[INFOGAP].reference!) {
    const obj = objects.find((o) => o.id === r.objectId)!;
    const zone = zones.find((z) => z.id === r.zoneId)!;
    assert.ok(obj.pos.x >= zone.pos.x && obj.pos.y >= zone.pos.y && obj.pos.y + obj.size.h <= zone.pos.y + zone.size.h + 1e-9);
  }
});

test("infogap: the 8-object cap applies per role view, not per item", () => {
  const p = demo();
  const item = p.items[INFOGAP];
  // 6 + 6 = 12 objects in the item, but neither person sees more than 6: valid.
  assert.deepEqual(validatePack(p), []);
  // 9 on the student's side is over the cap.
  for (let i = 0; i < 3; i++) {
    p.draggables.push({ id: `st-x${i}`, label: `x${i}` }, { id: `ref-x${i}`, label: `x${i}` });
    p.zones.push({ id: `tt-x${i}`, label: `slot ${i}` });
    item.pairs.push({ objectId: `st-x${i}`, zoneId: `tt-x${i}` });
    item.reference!.push({ objectId: `ref-x${i}`, zoneId: `tt-x${i}` });
  }
  expectProblem(p, /has 9 objects \(at most 8\)/);
});

test("the cap is unchanged for every other kind: 12 objects in a match is still too many", () => {
  const p = demo();
  for (let i = 0; i < 9; i++) p.draggables.push({ id: `m-${i}`, label: `m${i}` });
  p.items[2].pairs.push(...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ objectId: `m-${i}`, zoneId: "match-bus" })));
  expectProblem(p, /has 12 objects \(at most 8\)/);
});

test("infogap: rejects a missing reference, a label mismatch, a shared object, and a reference on another kind", () => {
  const noRef = demo();
  delete noRef.items[INFOGAP].reference;
  expectProblem(noRef, /no reference arrangement/);

  const mismatch = demo();
  mismatch.items[INFOGAP].reference![0].objectId = "ref-music";
  expectProblem(mismatch, /share a zone but not a label/);

  const shared = demo();
  shared.items[INFOGAP].reference![0].objectId = "st-maths";
  expectProblem(shared, /both the teacher's and the student's side/);

  const elsewhere = demo();
  elsewhere.items[0].reference = [{ objectId: "ref-maths", zoneId: "bin-forbidden" }];
  expectProblem(elsewhere, /only an infogap activity has/);
});

test("infogap: no distractors, and every slot needs its one reference object", () => {
  const p = demo();
  p.items[INFOGAP].distractors = ["must-to"];
  expectProblem(p, /infogap activity and can't have distractors/);
  const q = demo();
  q.items[INFOGAP].reference!.pop();
  expectProblem(q, /exactly one reference object in each of its zones/);
});

test("binCapacity counts a grid of chips", () => {
  assert.deepEqual(binCapacity({ w: 0.45, h: 0.49 }, { w: 0.2, h: 0.08 }), { cols: 2, rows: 4 });
});

// --- What the relay says, built from the pack it holds. ---

test("the place sentence comes from the pack's template", () => {
  const pack = loadValidPack(legacyRaw());
  const { objects } = resolveItem(pack, 9);
  const zone = zonesOf(objects)[0];
  const ball = objects.find((o) => o.id === "ball")!;
  // The zone sits between the table and the chair, so the sentence names those two.
  assert.equal(correctDropText(pack, pack.items[9], zone, ball), "The ball is between the table and chair.");
  const second = resolveItem(pack, 1).objects;
  assert.equal(correctDropText(pack, pack.items[1], zonesOf(second)[0], second.find((o) => o.id === "ball")!), "The ball is under the table.");
});

test("number agreement: a plural object gets 'are', a singular one 'is'", () => {
  const pack = loadValidPack(legacyRaw());
  assert.equal(pack.draggables.find((d) => d.id === "keys")?.plural, true);
  const first = resolveItem(pack, 0).objects; // keys on the table
  assert.equal(correctDropText(pack, pack.items[0], zonesOf(first)[0], first.find((o) => o.id === "keys")!), "The keys are on the table.");
  const second = resolveItem(pack, 1).objects; // ball under the table
  assert.equal(correctDropText(pack, pack.items[1], zonesOf(second)[0], second.find((o) => o.id === "ball")!), "The ball is under the table.");
});

test("a pack without {be} or the plural flag reads exactly as before", () => {
  const raw = legacyRaw() as { sentenceTemplate: string; draggables: { id: string; plural?: boolean }[] };
  raw.sentenceTemplate = "The {object} is {relation} the {anchor}.";
  for (const d of raw.draggables) delete d.plural;
  const pack = loadValidPack(raw);
  const first = resolveItem(pack, 0).objects;
  assert.equal(correctDropText(pack, pack.items[0], zonesOf(first)[0], first.find((o) => o.id === "keys")!), "The keys is on the table.");
});

test("other kinds get their feedback line, or nothing", () => {
  const pack = loadValidPack(demoRaw());
  const { objects } = resolveItem(pack, 0);
  assert.equal(correctDropText(pack, pack.items[0], zonesOf(objects)[0], objects[0]), "Yes, that's where it belongs.");
  const ig = resolveItem(pack, 3).objects;
  assert.equal(correctDropText(pack, pack.items[3], zonesOf(ig)[0], ig[0]), undefined);
});

test("the teacher lesson carries the key and the wrong chips, by label", () => {
  const lesson = teacherLesson(loadValidPack(demoRaw()));
  assert.equal(lesson.packId, "demo-modals");
  assert.ok(lesson.items[1].key.includes("must → [1]"));
  assert.deepEqual(lesson.items[1].wrong, ["must to", "don't must"]);
  assert.ok(lesson.items[3].key.includes("maths → Monday 9:00"));
});

test("planned minutes: carried to the teacher's view; optional; a bad value is named", () => {
  const pack = loadValidPack(demoRaw());
  assert.deepEqual(teacherLesson(pack).items.map((i) => i.minutes), [5, 4, 3, 8]);
  const none = loadValidPack(legacyRaw());
  assert.ok(teacherLesson(none).items.every((i) => !("minutes" in i)), "no estimate means no field, never a guessed time");
  for (const bad of [0, -2, 91, "five", null]) {
    const raw = demoRaw() as { items: Record<string, unknown>[] };
    raw.items[0].minutes = bad;
    assert.ok(validatePack(normalizePack(raw)).some((p) => /planned minutes/.test(p)), `minutes ${String(bad)} was accepted`);
  }
});

// --- Prompt 17: slides, talk stages, teacher notes, draft flags. ---

const lessonRaw = () => readJson(join(BUNDLED_PACKS, "conditionals-1-dec.json")) as { items: Record<string, unknown>[] };

test("a slide never carries an answer: → or [brackets] anywhere on it fails validation", () => {
  for (const bad of ["1. If I ___ (leave) earlier → had left", "1. If I [had left] earlier", "You [1] be 18."]) {
    const raw = lessonRaw();
    const slide = raw.items.find((i) => i.kind === "slide")! as { slide: { lines: string[] } };
    slide.slide.lines[0] = bad;
    assert.ok(validatePack(normalizePack(raw)).some((p) => /carries an answer/.test(p)), `accepted: ${bad}`);
  }
  const raw = lessonRaw();
  (raw.items.find((i) => i.kind === "slide")! as { slide: { heading: string } }).slide.heading = "Answers → here";
  assert.ok(validatePack(normalizePack(raw)).some((p) => /heading carries an answer/.test(p)));
});

test("slides and talk stages have nothing to drag; a slide needs lines; only a slide has slide content", () => {
  const raw = lessonRaw();
  raw.items[0].pairs = [{ objectId: "x", zoneId: "y" }];
  assert.ok(validatePack(normalizePack(raw)).some((p) => /talk and can't have answers/.test(p)));
  const raw2 = lessonRaw();
  (raw2.items.find((i) => i.kind === "slide")! as { slide: { lines: string[] } }).slide.lines = [];
  assert.ok(validatePack(normalizePack(raw2)).some((p) => /slide with no lines/.test(p)));
  const raw3 = lessonRaw();
  raw3.items[0].slide = { heading: "x", lines: ["y"] };
  assert.ok(validatePack(normalizePack(raw3)).some((p) => /slide content but is not a slide/.test(p)));
});

test("a talk stage puts nothing on the stage; a slide puts only read-only text both people see", () => {
  const pack = loadValidPack(lessonRaw());
  const talk = pack.items.findIndex((i) => i.kind === "talk");
  const slide = pack.items.findIndex((i) => i.kind === "slide");
  assert.deepEqual(resolveItem(pack, talk).objects, []);
  const objects = resolveItem(pack, slide).objects;
  assert.ok(objects.length >= 3);
  assert.ok(objects.every((o) => o.kind === "text" && o.visibleTo === "both" && Array.isArray(o.draggableBy) && o.draggableBy.length === 0));
  assert.ok(objects.every((o) => o.pos.y + o.size.h <= 1), "a full slide fits the stage");
});

test("⚑ marks: allowed in a draft under review, refused everywhere else, and counted", () => {
  const raw = lessonRaw();
  const notes = raw.items[0].notes as { lines: string[] }[];
  notes[0].lines.push(`1. If I ___ (leave) earlier → had left ${FLAG_CHECK}`, `"A line she never wrote." ${FLAG_NOT_IN_PDF}`);
  const pack = normalizePack(raw);
  assert.ok(validatePack(pack).some((p) => /⚑ marks to check/.test(p)), "a flagged lesson must not load or save");
  assert.deepEqual(validatePack(pack, { allowFlags: true }), []);
  assert.deepEqual(countFlags(pack), { check: 1, notInPdf: 1 });
  assert.equal(describeFlags(countFlags(pack)), "1 answer to check, 1 line not in your PDF");
  assert.equal(describeFlags({ check: 0, notInPdf: 0 }), "");
});

test("notes: quotes are spoken, → is the answer, an unbalanced quote leaves the card plain; the teacher's view carries them", () => {
  const segs = noteSegments({ title: "t", lines: ['Ask: "Did I pass?" (No.)', "1. If I ___ (leave) → had left"] });
  assert.deepEqual(segs[0].filter((s) => s.spoken).map((s) => s.text), ['"Did I pass?"']);
  assert.deepEqual(segs[1].filter((s) => s.answer).map((s) => s.text), ["→ had left"]);
  const broken = noteSegments({ title: "t", lines: ['"Fine."', 'Broken "line'] });
  assert.ok(broken.flat().every((s) => !s.spoken));
  assert.deepEqual(unbalancedLines({ title: "t", lines: ['"Fine."', 'Broken "line'] }), [2]);
  const pack = loadValidPack(lessonRaw());
  assert.deepEqual(teacherLesson(pack).items[0].notes, pack.items[0].notes);
});

test("the 1 December lesson rebuilt: eight slides, and every blue line and amber answer of its deck intact in the notes", () => {
  const pack = loadValidPack(lessonRaw());
  const slides = pack.items.filter((i) => i.kind === "slide");
  assert.equal(slides.length, 8);
  assert.deepEqual(
    slides.map((s) => s.slide!.heading),
    ["Third conditional — examples", "Third conditional — practice", "Mixed A — examples", "Mixed A — practice", "Mixed B — examples", "Mixed B — practice", "Mixed C — examples", "Mixed C — practice"],
  );
  const inPack = { spoken: new Set<string>(), answer: new Set<string>() };
  for (const item of pack.items) {
    for (const card of item.notes ?? []) {
      for (const s of noteSegments(card).flat()) {
        if (s.spoken) inPack.spoken.add(s.text);
        if (s.answer) inPack.answer.add(s.text);
      }
    }
  }
  type VennCard = { kind: string; title: string; text?: string; lines?: string[]; items?: (string | { text: string })[] };
  const deck = readJson(join(BUNDLED_PACKS, "..", "test-fixtures", "lesson-1-dec.venn.json")) as { sections: { title: string; cards: VennCard[] }[] };
  let spoken = 0;
  let answers = 0;
  for (const section of deck.sections.filter((s) => s.title !== "Slides")) {
    for (const c of section.cards) {
      if (c.text?.startsWith("CHANGE TO SLIDE")) continue;
      const lines = c.kind === "list" ? c.lines! : c.kind === "checklist" ? c.items!.map((i) => (typeof i === "string" ? i : i.text)) : [c.text!];
      for (const s of noteSegments({ title: c.title, lines }).flat()) {
        if (s.spoken) assert.ok(inPack.spoken.has(s.text), `lost a spoken line from "${c.title}": ${s.text.slice(0, 60)}`), spoken++;
        if (s.answer) assert.ok(inPack.answer.has(s.text), `lost an answer from "${c.title}": ${s.text}`), answers++;
      }
    }
  }
  assert.ok(spoken > 80 && answers > 20, `checked ${spoken} spoken lines and ${answers} answers`);
});
