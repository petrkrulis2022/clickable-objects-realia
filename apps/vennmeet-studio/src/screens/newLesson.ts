import { buildExerciseSet, buildLessonDeck, chatRequest, GenerationError, LEVELS, type LessonBrief, type Level, type ProgressEvent } from "@vennmeet/lesson-gen";
import { cantReadPdfs } from "../ai";
import { aiFailure, aiLabel, currentClient, failureBox } from "../aiSupport";
import { C, type Bi } from "../copy";
import { bi, button, el, field, input, option, say, status, textarea } from "../dom";
import { base64Bytes, parseLink, readMaterial, sizeText } from "../files";
import { T, tr } from "../i18n";
import { go } from "../nav";
import { aiChoice, state } from "../state";

// New lesson: the materials (in memory only), the brief, the planning chat (streamed), and Build, which writes the
// homework set and then the teacher's notes, each checked (one retry), with progress shown. Nothing is used until
// the teacher reviews it.

/** The brief as the generator takes it, from what is on the screen now. */
export function currentBrief(): LessonBrief {
  const b = state.brief;
  return {
    studentName: b.studentName.trim() || undefined,
    level: b.level,
    minutes: b.minutes,
    topic: b.topic,
    notesLanguage: b.notesLanguage,
    studentLanguage: b.studentLanguage.trim() || "Czech",
    teacherNotes: b.teacherNotes.trim() || undefined,
    materials: state.materials,
    chat: state.chat,
  };
}

/** The lesson's title without the student's name the deck's name starts with. */
export function titleFromDeckName(name: string, student?: string): string {
  const prefix = student?.trim() ? `${student.trim()} · ` : "";
  return prefix && name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

/** Before any request: an AI is chosen, and it can read what is being sent. Returns the problem to show, if any. */
function cannotAsk(): HTMLElement | null {
  if (!currentClient()) return el("div", { cls: "problem" }, el("p", {}, T(C.noAi)), button(C.connectOwn, () => void go("ai"), "small"));
  if (cantReadPdfs(aiChoice(), state.materials)) return el("div", { cls: "problem" }, el("p", {}, T(C.grokPdf)), button(C.change, () => void go("ai"), "small"));
  return null;
}

// ---------- 1. materials ----------

function materialsCard(): HTMLElement {
  const list = el("ul", { cls: "materials" });
  const said = status();
  const render = () => {
    list.replaceChildren(
      ...(state.materials.length
        ? state.materials.map((m, i) => {
            const name = m.kind === "link" ? m.url : m.name;
            const detail: Node = m.kind === "pdf" ? document.createTextNode(`PDF · ${sizeText(base64Bytes(m.data))}`) : T(m.kind === "text" ? C.chars(m.text.length.toLocaleString("cs-CZ")) : C.linkKind);
            const remove = button(C.remove, () => {
              state.materials.splice(i, 1);
              render();
            }, "quiet small");
            return el("li", {}, el("span", { cls: `mk mk-${m.kind}`, textContent: m.kind === "pdf" ? "PDF" : m.kind === "text" ? "TXT" : "URL" }), el("span", { cls: "mname", textContent: name }), el("span", { cls: "note" }, detail), remove);
          })
        : [bi("li", C.noMaterials, "empty")]),
    );
  };
  render();

  const files = el("input", { type: "file", accept: ".pdf,.txt,application/pdf,text/plain", multiple: true, id: "material-files", cls: "visually-hidden" });
  const pick = el("label", { cls: "btn", htmlFor: "material-files" }, T(C.addFiles));
  files.addEventListener("change", async () => {
    const problems: Bi[] = [];
    for (const file of Array.from(files.files ?? [])) {
      const r = await readMaterial(file, state.materials);
      if (r.ok) state.materials.push(r.material);
      else problems.push(r.problem === "type" ? C.fileType(r.name) : r.problem === "size" ? C.fileTooBig(r.name) : C.pdfLimit);
    }
    files.value = "";
    render();
    if (problems.length) {
      said.className = "status bad";
      said.replaceChildren(...problems.flatMap((p, i) => (i ? [" ", T(p)] : [T(p)])));
    } else say(said, null);
  });

  const paste = textarea({ rows: 4, id: "material-paste" }, C.pastePlaceholder);
  const addText = button(C.addText, () => {
    const text = paste.value.trim();
    if (!text) return;
    const n = state.materials.filter((m) => m.kind === "text" && !/\.txt$/i.test(m.name)).length + 1;
    state.materials.push({ kind: "text", name: tr(C.pastedName(n)), text });
    paste.value = "";
    render();
  }, "small");

  const link = input({ type: "url", id: "material-link", placeholder: "https://…" });
  const addLink = button(C.addLink, () => {
    const url = parseLink(link.value);
    if (!url) return say(said, C.badLink, "bad");
    state.materials.push({ kind: "link", url });
    link.value = "";
    say(said, null);
    render();
  }, "small");

  return el("section", { cls: "card" },
    bi("h2", C.step1),
    el("p", { cls: "assure" }, T(C.materialsStay)),
    el("p", { cls: "assure" }, T(C.neverCopies)),
    el("div", { cls: "row" }, files, pick),
    list,
    said,
    field(C.pasteLabel, paste),
    el("div", { cls: "row" }, addText),
    field(C.linkLabel, el("span", { cls: "row tight" }, link, addLink), C.linkNote),
  );
}

// ---------- 2. the brief ----------

function briefCard(): HTMLElement {
  const b = state.brief;
  const name = input({ id: "brief-student", value: b.studentName, autocomplete: "off" });
  name.addEventListener("input", () => (b.studentName = name.value));
  const level = el("select", { id: "brief-level" });
  for (const l of LEVELS) level.append(option(l, l));
  level.value = b.level;
  level.addEventListener("change", () => (b.level = level.value as Level));
  const minutes = input({ id: "brief-minutes", type: "number", min: "15", max: "180", step: "5", value: String(b.minutes) });
  minutes.addEventListener("input", () => {
    const n = Math.round(Number(minutes.value));
    if (Number.isFinite(n) && n >= 15 && n <= 180) b.minutes = n;
  });
  const topic = input({ id: "brief-topic", value: b.topic }, C.topicPlaceholder);
  topic.addEventListener("input", () => (b.topic = topic.value));
  const notesLang = el("select", { id: "brief-notes-lang" }, option("cs", C.czech), option("en", C.english));
  notesLang.value = b.notesLanguage;
  notesLang.addEventListener("change", () => (b.notesLanguage = notesLang.value as "cs" | "en"));
  const langs = el("datalist", { id: "student-langs" }, ...["Czech", "Slovak", "Polish", "German", "Ukrainian", "Russian", "Hungarian", "Spanish", "Italian", "French", "Portuguese", "Arabic", "Vietnamese"].map((l) => el("option", { value: l })));
  const studentLang = input({ id: "brief-student-lang", value: b.studentLanguage, autocomplete: "off" });
  studentLang.setAttribute("list", langs.id);
  studentLang.addEventListener("input", () => (b.studentLanguage = studentLang.value));
  const notes = textarea({ id: "brief-notes", rows: 3, value: b.teacherNotes }, C.teacherNotesPlaceholder);
  notes.addEventListener("input", () => (b.teacherNotes = notes.value));
  return el("section", { cls: "card" },
    bi("h2", C.step2),
    el("div", { cls: "grid2" },
      field(C.studentName, name),
      field(C.topic, topic),
      field(C.level, level),
      field(C.minutes, minutes),
      field(C.notesLanguage, notesLang),
      field(C.studentLanguage, el("span", { cls: "with-list" }, studentLang, langs)),
    ),
    field(C.teacherNotes, notes),
  );
}

// ---------- 3. the planning chat ----------

function bubble(role: "user" | "assistant", text: string): HTMLElement {
  return el("div", { cls: `msg ${role}` }, el("div", { cls: "who" }, role === "user" ? T(C.you) : "AI"), el("div", { cls: "text", textContent: text }));
}

function chatCard(): HTMLElement {
  const log = el("div", { cls: "chatlog", id: "chat-log" });
  log.setAttribute("aria-live", "polite");
  const render = () => log.replaceChildren(...state.chat.map((t) => bubble(t.role, t.text)));
  render();
  const box = textarea({ id: "chat-input", rows: 3 }, C.chatPlaceholder);
  const problem = el("div");
  let controller: AbortController | null = null;
  const stop = button(C.stop, () => controller?.abort(), "quiet small");
  stop.disabled = true;

  const send = button(C.chatSend, async () => {
    const text = box.value.trim();
    if (!text || controller) return;
    problem.replaceChildren();
    const blocked = cannotAsk();
    if (blocked) return void problem.append(blocked);
    const llm = currentClient()!;
    state.chat.push({ role: "user", text });
    box.value = "";
    render();
    const answer = bubble("assistant", "…");
    log.append(answer);
    const out = answer.querySelector(".text")!;
    controller = new AbortController();
    send.disabled = true;
    stop.disabled = false;
    try {
      const reply = await llm.chat({ ...chatRequest(currentBrief(), state.chat), signal: controller.signal, onText: (_d, soFar) => (out.textContent = soFar) });
      const said = reply.text.trim() || "…";
      state.chat.push({ role: "assistant", text: said });
      out.textContent = said;
      if (reply.stopped === "refusal") problem.append(failureBox({ message: C.errRefusal, offerOwn: false }));
    } catch (err) {
      // The question goes back in the box, and out of the chat, so the chat stays in turns.
      state.chat.pop();
      box.value = text;
      render();
      problem.append(failureBox(aiFailure(err)));
    } finally {
      controller = null;
      send.disabled = false;
      stop.disabled = true;
    }
  }, "primary");
  box.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) send.click();
  });
  const clear = button(C.chatClear, () => {
    if (controller) return;
    state.chat = [];
    render();
  }, "quiet small");
  return el("section", { cls: "card" },
    bi("h2", C.step3),
    el("p", { cls: "note" }, T(C.chatHelp)),
    el("p", { cls: "using" }, T(C.usingAi("")), el("b", {}, T(aiLabel())), " ", button(C.change, () => void go("ai"), "linkish")),
    log,
    box,
    el("div", { cls: "row" }, send, stop, clear),
    problem,
  );
}

// ---------- 4. build ----------

function buildCard(): HTMLElement {
  const progress = el("div", { cls: "progress", id: "build-progress" });
  progress.setAttribute("role", "status");
  const result = el("div", { id: "build-result" });
  const buildBtn = button(C.build, () => void run(false), "primary big");
  buildBtn.id = "build";

  const line = (text: Bi, extra = "") => progress.append(el("p", {}, T(text), extra ? el("span", { cls: "note", textContent: ` ${extra}` }) : null));
  const watcher = (stageText: Bi) => {
    let current: HTMLElement | null = null;
    return (e: ProgressEvent) => {
      if (e.stage === "asking") {
        current = el("p", {}, T(e.attempt === 1 ? stageText : C.progressRetry), el("span", { cls: "note count" }));
        progress.append(current);
      } else if (e.stage === "writing" && current) {
        const n = e.chars.toLocaleString();
        current.querySelector(".count")!.replaceChildren(" (", T(C.chars(n)), ")");
      } else if (e.stage === "checking") line(C.progressChecking);
    };
  };

  async function run(notesOnly: boolean) {
    result.replaceChildren();
    const brief = currentBrief();
    if (!brief.topic.trim() && !brief.materials.length && !brief.chat?.length) return void result.append(el("div", { cls: "problem" }, el("p", {}, T(C.needSomething))));
    const blocked = cannotAsk();
    if (blocked) return void result.append(blocked);
    const llm = currentClient()!;
    buildBtn.disabled = true;
    progress.replaceChildren();
    try {
      let set = notesOnly ? state.pendingSet : null;
      if (!set) {
        set = await buildExerciseSet(llm, brief, { onProgress: watcher(C.progressExercises) });
        state.pendingSet = set;
      }
      const deck = await buildLessonDeck(llm, brief, set, { onProgress: watcher(C.progressNotes) });
      line(C.progressDone);
      state.pendingSet = null;
      state.review = {
        source: "built",
        title: titleFromDeckName(deck.name, brief.studentName),
        studentName: brief.studentName ?? "",
        notesLanguage: brief.notesLanguage,
        set,
        deck,
      };
      void go("review");
    } catch (err) {
      result.append(buildFailure(err, () => void run(false), state.pendingSet ? () => void run(true) : null));
    } finally {
      buildBtn.disabled = false;
    }
  }

  return el("section", { cls: "card" }, bi("h2", C.step4), el("p", { cls: "note" }, T(C.buildHelp)), el("p", { cls: "assure" }, T(C.neverCopies)), buildBtn, progress, result);
}

/** What went wrong in a build: plainly, with the problems and the AI's raw answer, and a way to try again. */
export function buildFailure(err: unknown, again: () => void, notesAgain: (() => void) | null): HTMLElement {
  const box = el("div", { cls: "problem", id: "build-error" });
  if (err instanceof GenerationError) {
    box.append(el("p", {}, T(err.kind === "refusal" ? C.errRefusal : err.kind === "length" ? C.errLength : C.errInvalid)));
    if (err.problems.length) box.append(el("details", { open: true }, el("summary", {}, T(C.problems)), el("ul", { cls: "problems" }, ...err.problems.map((p) => el("li", { textContent: p })))));
    box.append(el("details", {}, el("summary", {}, T(C.rawOutput)), el("pre", { cls: "raw", textContent: err.raw || "(empty)" })));
  } else {
    const f = aiFailure(err);
    box.append(failureBox(f));
  }
  if (notesAgain) box.append(el("p", {}, T(C.setKept)));
  const againBtn = button(C.tryAgain, again, notesAgain ? "small" : "primary small");
  againBtn.id = "build-again";
  const notesBtn = notesAgain ? button(C.retryNotes, notesAgain, "primary small") : null;
  if (notesBtn) notesBtn.id = "build-notes-again";
  box.append(el("div", { cls: "row" }, notesBtn, againBtn));
  return box;
}

export function newLessonScreen(): HTMLElement {
  return el("div", { cls: "stack" },
    bi("h1", C.navNew),
    state.me && !state.me.ok ? el("div", { cls: "problem" }, el("p", {}, T(C.planEnded))) : null,
    materialsCard(),
    briefCard(),
    chatCard(),
    buildCard(),
  );
}
