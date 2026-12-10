import { getSelectedPackId } from "../realia/pack";
import { loadValidPack, PackValidationError, type LessonPack } from "@realia/shared";
import {
  draftFromLessonPlan,
  draftLesson,
  fetchPack,
  latestSeed,
  type DraftLesson,
  type Door,
  type LessonBrief,
  type LessonPlanDraft,
  type RawMaterial,
} from "./api";
import { documentToMaterial, isPhoto, MAX_PHOTOS, photoToMaterial, recordingToMaterial } from "./images";
import { renderServiceError } from "./errors";
import { LOCAL_SERVICES } from "../buildFlags";
import { newPastePackId, parsePaste, type PasteDraft } from "./pasteDoor";

// One form, three doors into the one generator, five fields. Teachers
// will not fill in more than five, so there are five.

const DEFAULTS_KEY = "realia.briefDefaults";
const LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"];

/** The parts of the brief that rarely change between lessons. Never the photos. */
interface BriefDefaults {
  lengthMinutes: number;
  format: "one-to-one" | "group";
  level: string;
  firstLanguage: string;
}

async function loadDefaults(): Promise<BriefDefaults> {
  const stored = (await chrome.storage.local.get(DEFAULTS_KEY))[DEFAULTS_KEY] as Partial<BriefDefaults> | undefined;
  return { lengthMinutes: 60, format: "one-to-one", level: "B1", firstLanguage: "", ...stored };
}

export interface LessonFormHandlers {
  onDraft: (draft: DraftLesson, brief: LessonBrief) => void;
  /** The paste door: parsed locally, no model, no network. */
  onPaste: (paste: PasteDraft, packId: string, translationLang: string) => void;
  /** My lesson plan: her PDF, Word file or text, drafted with her words kept. */
  onLessonPlan: (draft: LessonPlanDraft) => void;
  /** A Realia lesson file she downloaded earlier: validated strictly, no model. */
  onLessonFile: (pack: LessonPack) => void;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, string | number | boolean> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
}

function field(labelText: string, ...controls: Node[]): HTMLLabelElement {
  return el("label", { className: "co-field" }, el("span", { className: "co-field-label" }, labelText), ...controls);
}

export async function mountLessonForm(root: HTMLElement, handlers: LessonFormHandlers): Promise<void> {
  const defaults = await loadDefaults();
  root.replaceChildren();

  root.append(
    el("h2", {}, "Prepare a lesson"),
    el(
      "p",
      { className: "co-draft-hint" },
      LOCAL_SERVICES
        ? "Claude drafts the drag-and-drop activities and a teaching plan with the answer key. You review both before anything is used. Photos are only read for this draft — they are never saved or shown on the stage."
        : "Paste a gap exercise in your own sentences, or open a Realia lesson file. Nothing is drafted for you, and you review the lesson before anything is used.",
    ),
  );

  // --- The doors: three through the model, one straight from the teacher's own sentences. ---
  // The store build has only the doors that need no service: your own sentences, and a lesson file.
  const doors: Array<[Door | "paste" | "plan", string]> = LOCAL_SERVICES
    ? [
        ["plan", "My lesson plan (PDF, Word, text — or a lesson file)"],
        ["coursebook", "From this week's coursebook pages"],
        ["last-lesson", "From last lesson (its results and pack)"],
        ["scratch", "From scratch (just my notes below)"],
        ["paste", "Paste a gap exercise (no AI — your exact sentences)"],
      ]
    : [
        ["paste", "Paste a gap exercise (your exact sentences)"],
        ["plan", "Open a Realia lesson file (.json)"],
      ];
  const firstDoor = doors[0][0];
  const doorRow = el("div", { className: "co-doors" });
  for (const [value, text] of doors) {
    const input = el("input", { type: "radio", name: "door", value, checked: value === firstDoor });
    doorRow.append(el("label", { className: "co-door" }, input, text));
  }
  root.append(doorRow);
  const selected = () => doorRow.querySelector<HTMLInputElement>("input:checked")?.value ?? firstDoor;
  const door = () => selected() as Door;

  // 1. Photos (and notes).
  const fileInput = el("input", { type: "file", multiple: true, accept: "image/*,.txt,.md,.pdf,.docx" });
  const fileList = el("ul", { className: "co-draft-file-list" });
  fileInput.addEventListener("change", () => {
    fileList.replaceChildren(
      ...Array.from(fileInput.files ?? []).map((f) => el("li", {}, `${isPhoto(f) ? "📷" : "📄"} ${f.name}`)),
    );
  });
  const photosField = field("1. Photos of the pages (and any notes or last lesson's transcript)", fileInput, fileList);

  // 2. Length and format.
  const lengthInput = el("input", { type: "number", min: "15", max: "180", step: "5", value: String(defaults.lengthMinutes) });
  const formatSelect = el("select", {}, el("option", { value: "one-to-one" }, "one-to-one"), el("option", { value: "group" }, "group"));
  formatSelect.value = defaults.format;
  const lengthField = field("2. How long, and who", el("div", { className: "co-row" }, lengthInput, el("span", {}, "minutes"), formatSelect));

  // 3. The student.
  const levelSelect = el("select", {}, ...LEVELS.map((l) => el("option", { value: l }, l)));
  levelSelect.value = defaults.level;
  const languageInput = el("input", { type: "text", placeholder: "first language, e.g. Czech", value: defaults.firstLanguage });
  const studentField = field("3. The student: level and first language", el("div", { className: "co-row" }, levelSelect, languageInput));

  // 4. Done / new.
  const doneInput = el("textarea", {
    rows: 2,
    placeholder: "e.g. vocabulary page was homework and is half done; modals are revision; exercise 4 is new",
  });
  const doneField = field("4. What is already done, and what is new", doneInput);

  // 5. Focus (optional), typed or spoken.
  const focusInput = el("textarea", { rows: 2, placeholder: "optional — e.g. mustn't vs don't have to" });
  const recordBtn = el("button", { type: "button", className: "co-draft-btn" }, "🎙 Say it instead");
  const recordStatus = el("span", { className: "co-draft-record-status" });
  const focusField = field("5. What to focus on", focusInput, el("div", { className: "co-draft-record-row" }, recordBtn, recordStatus));


  let recorded: Blob | null = null;
  let recorder: MediaRecorder | null = null;
  recordBtn.addEventListener("click", async () => {
    if (recorder) {
      recorder.stop();
      recorder = null;
      recordBtn.textContent = "🎙 Say it instead";
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks: Blob[] = [];
      recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (e) => chunks.push(e.data);
      recorder.onstop = () => {
        recorded = new Blob(chunks, { type: "audio/webm" });
        stream.getTracks().forEach((t) => t.stop());
        recordStatus.textContent = "Voice note recorded ✓ (transcribed by the service)";
      };
      recorder.start();
      recordBtn.textContent = "⏹ Stop";
      recordStatus.textContent = "Recording…";
    } catch {
      recordStatus.textContent = "Microphone access was denied.";
    }
  });

  const submit = el("button", { type: "button", className: "co-draft-btn co-draft-btn-primary" }, "Draft the lesson");
  const status = el("div", { className: "co-draft-status" });
  const generateSection = el("div", {}, photosField, lengthField, studentField, doneField, focusField, submit, status);
  root.append(generateSection);

  // --- The paste door. Parsed right here; nothing leaves this page. ---
  const pasteInput = el("textarea", {
    rows: 14,
    spellcheck: false,
    placeholder:
      "1. You ___ take a calculator into the exam.\n2. You ___ get ready to go.\n3. She ___ eat crisps and chocolate.\n---\nshouldn't | 'd better | ought to | should | must to | don't must",
  });
  const pasteBuild = el("button", { type: "button", className: "co-draft-btn co-draft-btn-primary" }, "Build from my sentences");
  const pasteStatus = el("div", { className: "co-draft-status" });
  const pasteSection = el(
    "div",
    {},
    el(
      "p",
      { className: "co-draft-hint" },
      "One sentence per line, each gap as ___ (or with its answer in [brackets]). Then a line of ---, then the word bank, entries separated by |. Words in the bank that fit no gap become the wrong chips. Your text is used exactly as you paste it.",
    ),
    pasteInput,
    pasteBuild,
    pasteStatus,
  );
  pasteSection.hidden = true;
  root.append(pasteSection);

  pasteBuild.addEventListener("click", () => {
    const result = parsePaste(pasteInput.value);
    if (!result.ok) {
      // Name every offending line; load nothing.
      const list = el("ul", { className: "co-error" });
      for (const e of result.errors) list.appendChild(el("li", {}, e));
      pasteStatus.replaceChildren(list);
      return;
    }
    pasteStatus.replaceChildren();
    handlers.onPaste(result.draft, newPastePackId(), languageInput.value.trim() || defaults.firstLanguage);
  });

  // --- My lesson plan. Her words, kept: Claude adds stages and marks; every line is checked against her text. ---
  const planFile = el("input", { type: "file", accept: ".pdf,.docx,.txt,.md,.json" });
  const planText = el("textarea", { rows: 8, placeholder: "…or paste your lesson plan here" });
  const planLang = el("input", { type: "text", placeholder: "student's first language, e.g. Czech", value: defaults.firstLanguage });
  const planSubmit = el("button", { type: "button", className: "co-draft-btn co-draft-btn-primary" }, "Open my lesson");
  const planStatus = el("div", { className: "co-draft-status" });
  const planSection = el(
    "div",
    {},
    el(
      "p",
      { className: "co-draft-hint" },
      LOCAL_SERVICES
        ? "Your lesson plan as a PDF or Word file (or pasted). Claude keeps your words and only splits them into stages: your notes (what you say, and the answers) and slides your student sees. Every line is checked against your file — anything not found, and any answer Claude had to write, is marked ⚑ for you to check before the lesson. A Realia lesson file (.json) opens directly, with no AI."
        : "A Realia lesson file (.json) opens directly, for you to review.",
    ),
    LOCAL_SERVICES ? field("Your lesson plan", planFile, planText) : field("Your lesson file", planFile),
    ...(LOCAL_SERVICES ? [field("The student's first language (for word cards)", planLang)] : []),
    planSubmit,
    planStatus,
  );
  planSection.hidden = true;
  root.append(planSection);

  planSubmit.addEventListener("click", async () => {
    const file = planFile.files?.[0];
    const pasted = planText.value.trim();
    if (!file && !pasted) {
      planStatus.replaceChildren("Choose your lesson plan file, or paste it.");
      return;
    }
    // A lesson file: strict validation, no model, nothing leaves this page.
    if (file && file.name.toLowerCase().endsWith(".json")) {
      try {
        handlers.onLessonFile(loadValidPack(JSON.parse(await file.text())));
      } catch (err) {
        const problems = err instanceof PackValidationError ? err.problems : [err instanceof Error ? err.message : String(err)];
        const list = el("ul", { className: "co-error" });
        for (const p of problems.slice(0, 10)) list.appendChild(el("li", {}, p));
        planStatus.replaceChildren(el("p", {}, "That lesson file can't be opened — nothing was loaded:"), list);
      }
      return;
    }
    if (!LOCAL_SERVICES) {
      planStatus.replaceChildren("Only a Realia lesson file (.json) opens here.");
      return;
    }
    planSubmit.disabled = true;
    const startedAt = Date.now();
    const tick = window.setInterval(() => {
      planStatus.replaceChildren(`Claude is reading your plan… ${Math.round((Date.now() - startedAt) / 1000)}s (usually one to three minutes)`);
    }, 1000);
    try {
      const materials: RawMaterial[] = [];
      if (file) materials.push(await documentToMaterial(file));
      if (pasted) materials.push({ kind: "text", filename: "pasted plan", text: pasted });
      const draft = await draftFromLessonPlan(materials, planLang.value.trim());
      planFile.value = "";
      handlers.onLessonPlan(draft);
    } catch (err) {
      planStatus.replaceChildren(renderServiceError("Couldn't open your lesson plan", err));
    } finally {
      window.clearInterval(tick);
      planSubmit.disabled = false;
    }
  });

  function syncDoor() {
    const isPaste = selected() === "paste";
    const isPlan = selected() === "plan";
    generateSection.hidden = isPaste || isPlan;
    pasteSection.hidden = !isPaste;
    planSection.hidden = !isPlan;
    photosField.querySelector(".co-field-label")!.textContent =
      door() === "scratch" ? "1. Notes (optional — no photos needed)" : "1. Photos of the pages (and any notes or last lesson's transcript)";
  }
  doorRow.addEventListener("change", syncDoor);
  syncDoor();

  submit.addEventListener("click", async () => {
    const files = Array.from(fileInput.files ?? []);
    const photos = files.filter(isPhoto);
    if (door() === "coursebook" && files.length === 0) {
      status.replaceChildren("Add a photo of the pages — or choose “From scratch”.");
      return;
    }
    if (photos.length > MAX_PHOTOS) {
      status.replaceChildren(`At most ${MAX_PHOTOS} photos per lesson.`);
      return;
    }

    const brief: LessonBrief = {
      door: door(),
      lengthMinutes: Math.max(15, Math.min(180, Number(lengthInput.value) || 60)),
      format: formatSelect.value as LessonBrief["format"],
      level: levelSelect.value,
      firstLanguage: languageInput.value.trim(),
      doneAndNew: doneInput.value.trim(),
      ...(focusInput.value.trim() ? { focus: focusInput.value.trim() } : {}),
    };
    await chrome.storage.local.set({
      [DEFAULTS_KEY]: { lengthMinutes: brief.lengthMinutes, format: brief.format, level: brief.level, firstLanguage: brief.firstLanguage },
    });

    submit.disabled = true;
    const startedAt = Date.now();
    const tick = window.setInterval(() => {
      status.replaceChildren(`Claude is reading the pages and drafting the lesson… ${Math.round((Date.now() - startedAt) / 1000)}s (usually one to three minutes)`);
    }, 1000);
    try {
      status.replaceChildren("Preparing the photos…");
      const materials: RawMaterial[] = [];
      for (const f of files) materials.push(isPhoto(f) ? await photoToMaterial(f) : await documentToMaterial(f));
      if (recorded) materials.push(await recordingToMaterial(recorded));

      let referencePack;
      let lastLesson;
      if (brief.door === "last-lesson") {
        const lastPackId = await getSelectedPackId();
        referencePack = await fetchPack(lastPackId);
        lastLesson = (await latestSeed(lastPackId)) ?? undefined;
      }

      const draft = await draftLesson({ brief, materials, referencePack, lastLesson });
      materials.length = 0; // the photos' bytes are not kept past the request
      fileInput.value = "";
      handlers.onDraft(draft, brief);
    } catch (err) {
      status.replaceChildren(renderServiceError("Couldn't draft the lesson", err));
    } finally {
      window.clearInterval(tick);
      submit.disabled = false;
    }
  });
}
