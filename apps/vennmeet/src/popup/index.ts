import type { Deck, Template } from "@vennmeet/shared";
import { PROVIDERS, providerInfo, type ProviderId } from "@vennmeet/ai";
import { JOB_AD_KEY, JOB_AD_MAX_CHARS, type AiStatus, type AiTestReply } from "../aiProtocol";
import { LIVE_HELP as LH } from "../copy";
import { isMeetCallPath, looksLikeCode, normalizeCode, PENDING_CODE_KEY, type CallKind } from "../content/call";
import { DECKS_KEY, SELECTED_DECK_KEY } from "../content/deckSource";
import { FADE_ROUND_KEY } from "../content/fade";
import { createDecksFromTemplate } from "../options/decks";
import { getSelectedPackId, setSelectedPackId } from "../realia/pack";
import { parseRelay, relayUrl, RELAY_KEY, STUDENT_GUIDE_URL, UPLOAD_KEY_KEY } from "../realia/relayConfig";
import { INTERVIEW_TEMPLATES, LESSON_TEMPLATES, TEMPLATES } from "../templates/index";
import { planLine, PLANS_URL, type KeyAccess } from "./plan";
import { fetchStudioLesson, fetchStudioLessons, importStudioLesson, lessonsToOffer, STUDIO_OPTION_PREFIX } from "./studioLessons";

// The popup. A guest types a code and is done: no question, no role. Only Create asks one question, for this
// room only: what kind of call is this? Roles come from the room (the creator hosts, the code-holder is the guest).

const NAME_KEY = "venn.myName";
const app = document.getElementById("app")!;

type Status = { call: { kind: CallKind; code: string; role: "host" | "guest" } | null; onCall: boolean; liveHelp?: boolean };
type Reply = { code: string; kind: CallKind; role: "host" | "guest" } | { error: string };

// ---------- small DOM helpers ----------

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { cls?: string } = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  const { cls, ...rest } = props;
  if (cls) e.className = cls;
  Object.assign(e, rest);
  for (const k of kids) e.append(k);
  return e;
}
const p = (text: string, cls = "") => el("p", { cls, textContent: text });
const button = (text: string, onClick: () => void, cls = "") => {
  const b = el("button", { cls, textContent: text });
  b.addEventListener("click", onClick);
  return b;
};
function screen(...kids: (Node | string)[]) {
  app.replaceChildren(el("h1", {}, el("img", { src: "icons/icon-32.png", alt: "" }), "VennMeet"), ...kids, footer());
}

// ---------- talking to the call tab ----------

async function meetTab(): Promise<chrome.tabs.Tab | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  // The tab's address is visible only on meet.google.com, the one site this extension may read.
  if (!tab?.id || !tab.url) return undefined;
  const url = new URL(tab.url);
  return url.hostname === "meet.google.com" ? tab : undefined;
}

async function ask<T>(msg: unknown, timeoutMs = 12000): Promise<T | undefined> {
  const tab = await meetTab();
  if (!tab?.id) return undefined;
  const answer = chrome.tabs.sendMessage(tab.id, msg).catch(() => undefined) as Promise<T | undefined>;
  const late = new Promise<undefined>((r) => setTimeout(() => r(undefined), timeoutMs));
  return Promise.race([answer, late]);
}

async function onMeetCall(): Promise<boolean> {
  const tab = await meetTab();
  return !!tab?.url && isMeetCallPath(new URL(tab.url).pathname.replace(/\/+$/, "") || "/");
}

// ---------- decks ----------

async function decks(): Promise<Record<string, Deck>> {
  return ((await chrome.storage.local.get(DECKS_KEY))[DECKS_KEY] as Record<string, Deck> | undefined) ?? {};
}

/**
 * "Your notes": a deck for the private panel, or a new one from a template. It applies at once; none means no panel.
 * With a saved key (Your key), lessons sent from the teacher studio are offered too, under "From your studio";
 * choosing one imports it here once (src/popup/studioLessons.ts). Only pickers that aren't limited to some
 * templates (the lesson and meeting screens) offer them.
 */
async function deckPicker(templates: Template[], onlyTemplates?: string[]): Promise<HTMLElement> {
  const all = await decks();
  const selected = (await chrome.storage.local.get(SELECTED_DECK_KEY))[SELECTED_DECK_KEY] as string | null | undefined;
  const select = el("select");
  const said = p("", "status");
  said.style.display = "none";
  select.append(el("option", { value: "", textContent: "No notes on screen" }));
  for (const d of Object.values(all)) {
    if (d.visibility !== "private") continue;
    if (onlyTemplates && !onlyTemplates.includes(d.template)) continue;
    select.append(el("option", { value: d.id, textContent: d.name }));
  }
  for (const t of templates) select.append(el("option", { value: `tpl:${t.id}`, textContent: `New from template: ${t.name}` }));
  select.value = selected && all[selected] && Array.from(select.options).some((o) => o.value === selected) ? selected : "";
  let shown = select.value;
  select.addEventListener("change", async () => {
    const v = select.value;
    if (v.startsWith("tpl:")) {
      const template = templates.find((t) => `tpl:${t.id}` === v)!;
      const made = createDecksFromTemplate(template);
      const next = { ...(await decks()) };
      for (const d of made) next[d.id] = d;
      const mine = made.find((d) => d.visibility === "private") ?? made[0];
      await chrome.storage.local.set({ [DECKS_KEY]: next, [SELECTED_DECK_KEY]: mine.id });
      void render(); // the new deck appears in the list, selected
      return;
    }
    if (v.startsWith(STUDIO_OPTION_PREFIX)) {
      select.disabled = true;
      said.className = "status";
      said.style.display = "";
      said.textContent = "Bringing the lesson from your studio…";
      try {
        const lesson = await fetchStudioLesson(await relayUrl(""), await savedKey(), v.slice(STUDIO_OPTION_PREFIX.length));
        const { decks: next, id } = importStudioLesson(lesson, await decks());
        await chrome.storage.local.set({ [DECKS_KEY]: next, [SELECTED_DECK_KEY]: id });
        void render(); // the lesson is now one of your notes, selected
      } catch (err) {
        select.disabled = false;
        select.value = shown;
        said.textContent = err instanceof Error ? err.message : "Couldn't bring the lesson. Try again in a moment.";
      }
      return;
    }
    shown = v;
    await chrome.storage.local.set({ [SELECTED_DECK_KEY]: v || null });
  });
  if (!onlyTemplates) void offerStudioLessons(select, all);
  return el("label", {}, "Your notes (only you see them)", select, said);
}

/** Adds "From your studio" to the notes picker: the studio's lessons not yet imported, if a key is saved. */
async function offerStudioLessons(select: HTMLSelectElement, all: Record<string, Deck>): Promise<void> {
  const key = await savedKey();
  if (!key) return;
  const result = await fetchStudioLessons(await relayUrl(""), key);
  if (!result.ok) return; // offline, or a key the studio doesn't take: the picker stays as it is
  const offer = lessonsToOffer(result.lessons, all);
  if (!offer.length) return;
  const group = el("optgroup", { label: "From your studio" });
  for (const l of offer) group.append(el("option", { value: `${STUDIO_OPTION_PREFIX}${l.id}`, textContent: l.title }));
  // After your own notes, before the templates.
  const firstTemplate = Array.from(select.options).find((o) => o.value.startsWith("tpl:"));
  select.insertBefore(group, firstTemplate ?? null);
}

async function nameField(): Promise<HTMLElement> {
  const input = el("input", { placeholder: "Your name, shown to the other side" });
  input.value = ((await chrome.storage.local.get(NAME_KEY))[NAME_KEY] as string | undefined) ?? "";
  input.addEventListener("change", () => void chrome.storage.local.set({ [NAME_KEY]: input.value.trim() }));
  return input;
}

// ---------- screens ----------

async function render() {
  const status = await ask<Status>({ type: "vm-status" }, 1500);
  if (status?.call) return inCall(status.call);
  home();
}

function home(message = "") {
  const code = el("input", { cls: "code", placeholder: "CODE", maxLength: 8, autocomplete: "off" });
  const status = p(message, "status");
  const join = button("Join", async () => {
    const c = normalizeCode(code.value);
    if (!looksLikeCode(c)) return void (status.textContent = "A code has six letters and numbers.");
    join.disabled = true;
    if (await onMeetCall()) {
      status.textContent = "Joining…";
      const reply = await ask<Reply>({ type: "vm-join", code: c });
      join.disabled = false;
      if (!reply) return void (status.textContent = "Couldn't reach the VennMeet server. Try again in a moment.");
      if ("error" in reply) return void (status.textContent = reply.error);
      return inCall(reply);
    }
    // Not in the call yet: the call joins it by itself when it opens.
    await chrome.storage.local.set({ [PENDING_CODE_KEY]: { code: c, at: Date.now() } });
    join.disabled = false;
    status.className = "status ok";
    status.textContent = "Saved. Open your Google Meet call and you're in.";
  }, "primary");
  code.addEventListener("keydown", (e) => e.key === "Enter" && join.click());
  screen(
    p("If someone sent you a code, enter it here."),
    el("div", { cls: "row" }, code, join),
    status,
    el("hr"),
    p("Starting a call yourself?", "muted"),
    button("Create", () => void chooseKind(), "wide"),
    planHint(),
  );
  code.focus();
}

// ---------- your key and plan ----------

async function savedKey(): Promise<string> {
  const v = (await chrome.storage.local.get(UPLOAD_KEY_KEY))[UPLOAD_KEY_KEY];
  return typeof v === "string" ? v.trim() : "";
}

/** What the relay says this key gives; null if it doesn't know the key, undefined if it couldn't be asked. */
async function keyAccess(key: string): Promise<KeyAccess | null | undefined> {
  try {
    const res = await fetch(await relayUrl("/billing/status"), { headers: { "x-upload-key": key } });
    if (res.status === 404) return null;
    return res.ok ? ((await res.json()) as KeyAccess) : undefined;
  } catch {
    return undefined;
  }
}

/** On the home screen, only for a host who has a key: one line about the plan, which opens Your key. */
function planHint(): HTMLElement {
  const line = el("button", { cls: "linkish" });
  line.style.display = "none";
  line.addEventListener("click", () => void keyScreen());
  void savedKey().then(async (key) => {
    if (!key) return;
    const access = await keyAccess(key);
    if (access === undefined) return;
    const plan = planLine(access);
    if (access?.plan === "pilot") return; // nothing to say to a pilot teacher here
    line.textContent = plan.text;
    line.style.display = "";
  });
  return line;
}

async function keyScreen() {
  const input = el("input", { placeholder: "vmk_…", type: "password", autocomplete: "off" });
  input.value = await savedKey();
  const status = p("", "status");
  const manage = button("Manage plan", async () => {
    manage.disabled = true;
    try {
      const res = await fetch(await relayUrl("/billing/portal"), { method: "POST", headers: { "x-upload-key": input.value.trim() } });
      const body = (await res.json()) as { url?: string; error?: string };
      if (body.url) await chrome.tabs.create({ url: body.url });
      else status.textContent = body.error ?? "Couldn't open your plan. Try again in a moment.";
    } catch {
      status.textContent = "Couldn't reach the VennMeet server. Try again in a moment.";
    }
    manage.disabled = false;
  }, "wide");
  const getKey = button("Try VennMeet free for 14 days", () => void chrome.tabs.create({ url: PLANS_URL }), "wide");
  manage.style.display = "none";
  async function refresh() {
    const key = input.value.trim();
    manage.style.display = "none";
    getKey.style.display = "";
    if (!key) return void (status.textContent = "");
    status.textContent = "Checking…";
    const access = await keyAccess(key);
    if (access === undefined) return void (status.textContent = "Couldn't reach the VennMeet server to check the key.");
    const plan = planLine(access);
    status.textContent = plan.text;
    manage.style.display = plan.manage ? "" : "none";
    getKey.style.display = plan.renew ? "" : "none";
  }
  const save = button("Save", async () => {
    const key = input.value.trim();
    if (key) await chrome.storage.local.set({ [UPLOAD_KEY_KEY]: key });
    else await chrome.storage.local.remove(UPLOAD_KEY_KEY);
    await refresh();
  }, "primary");
  screen(
    el("h2", { textContent: "Your key" }),
    p("Paste the key you got after starting your plan (or your pilot key). It's saved in this browser and lets you start rooms. Joining someone else's room never needs one.", "muted"),
    el("div", { cls: "row" }, input, save),
    status,
    manage,
    getKey,
    button("Back", () => home()),
  );
  void refresh();
}

async function chooseKind() {
  if (!(await onMeetCall())) return home("Open your Google Meet call first, then click Create there.");
  const kind = (k: CallKind, title: string, who: string) => {
    const b = el("button", { cls: "kind" }, el("b", { textContent: title }), el("span", { textContent: who }));
    b.addEventListener("click", () => void (k === "lesson" ? lessonScreen() : k === "meeting" ? meetingScreen() : interviewScreen()));
    return b;
  };
  screen(
    el("h2", { textContent: "What kind of call is this?" }),
    kind("lesson", "Lesson", "a teacher and a student"),
    kind("meeting", "Meeting", "two sides, each with their own notes"),
    kind("interview", "Interview", "practise with a coach, or just your notes"),
    button("Back", () => home()),
  );
}

async function createRoom(kind: CallKind, packId: string | undefined, status: HTMLElement, go: HTMLButtonElement) {
  go.disabled = true;
  status.textContent = "Creating the room…";
  const reply = await ask<Reply>({ type: "vm-create", kind, packId });
  go.disabled = false;
  if (!reply) return void (status.textContent = "Couldn't reach the VennMeet server. Try again in a moment.");
  if ("error" in reply) return void (status.textContent = reply.error);
  inCall(reply);
}

async function lessonScreen() {
  const status = p("", "status");
  const lessons = el("select");
  lessons.append(el("option", { value: "", textContent: "Loading lessons…" }));
  const go = button("Create the room", () => void createRoom("lesson", lessons.value || undefined, status, go), "primary wide");
  screen(
    el("h2", { textContent: "Lesson" }),
    el("label", {}, "The exercise you both see and move (Realia)", lessons),
    await deckPicker(LESSON_TEMPLATES),
    go,
    status,
    p("You'll get a code to give your student. They type it and are in.", "muted"),
    button("Back", () => void chooseKind()),
  );
  try {
    const res = await fetch(await relayUrl("/packs"));
    const { packs } = (await res.json()) as { packs: { id: string; title: string; custom: boolean }[] };
    const selected = await getSelectedPackId();
    lessons.replaceChildren(...packs.map((pk) => el("option", { value: pk.id, textContent: pk.custom ? `${pk.title} (yours)` : pk.title })));
    if (packs.some((pk) => pk.id === selected)) lessons.value = selected;
    lessons.addEventListener("change", () => void setSelectedPackId(lessons.value));
  } catch {
    lessons.replaceChildren(el("option", { value: "", textContent: "The lesson list couldn't be loaded" }));
    status.textContent = "Couldn't reach the VennMeet server for the lesson list. The room can still start with the standard lesson.";
  }
}

async function meetingScreen() {
  const status = p("", "status");
  const go = button("Create the room", () => void createRoom("meeting", undefined, status, go), "primary wide");
  screen(
    el("h2", { textContent: "Meeting" }),
    await deckPicker(TEMPLATES),
    el("label", {}, "Your name", await nameField()),
    go,
    status,
    p("The room adds a shared layer both sides see: agenda, decisions, actions. Your notes stay yours.", "muted"),
    button("Back", () => void chooseKind()),
  );
}

async function interviewScreen() {
  const live = await liveHelpSection();
  screen(
    el("h2", { textContent: "Interview" }),
    (() => {
      const b = el("button", { cls: "kind" }, el("b", { textContent: "Practise with a coach" }), el("span", { textContent: "creates a room: you and your coach" }));
      b.addEventListener("click", () => void coachScreen());
      return b;
    })(),
    (() => {
      const b = el("button", { cls: "kind" }, el("b", { textContent: "Just my notes" }), el("span", { textContent: "no room: your notes on this computer only" }));
      b.addEventListener("click", () => void soloScreen());
      return b;
    })(),
    live,
    button("Back", () => void chooseKind()),
  );
}

// ---------- Live help: your own AI, cues from your own stories ----------

async function aiStatus(): Promise<AiStatus> {
  try {
    return ((await chrome.runtime.sendMessage({ type: "venn.ai.status" })) as AiStatus | undefined) ?? { connected: false };
  } catch {
    return { connected: false };
  }
}

/**
 * "Live help": connect your AI (the key is tested and saved by the service worker, kept in this browser only),
 * an optional job ad, and starting it in this call. Starting goes to the call's tab; in a real interview the panel
 * there first posts one line in the Meet chat.
 */
async function liveHelpSection(): Promise<HTMLElement> {
  let status = await aiStatus();
  const tabStatus = await ask<Status>({ type: "vm-status" }, 1500);
  let running = !!tabStatus?.liveHelp;

  const provider = el("select");
  for (const pr of PROVIDERS) provider.append(el("option", { value: pr.id, textContent: pr.label }));
  provider.value = status.connected ? status.provider : PROVIDERS[0].id;
  const note = p("", "muted");
  const keyLink = el("a", { href: "#" });
  keyLink.addEventListener("click", (e) => {
    e.preventDefault();
    void chrome.tabs.create({ url: providerInfo(provider.value as ProviderId).keyPage });
  });
  const key = el("input", { type: "password", autocomplete: "off", spellcheck: false });
  const models = el("datalist", { id: "venn-ai-models" });
  const model = el("input", { autocomplete: "off", spellcheck: false });
  model.setAttribute("list", models.id);
  const stays = p("", "muted");
  const said = p("", "status");

  function fillProvider(keepModel: boolean) {
    const info = providerInfo(provider.value as ProviderId);
    note.textContent = info.note ?? "";
    note.style.display = info.note ? "" : "none";
    keyLink.textContent = LH.keyLink(info.label);
    models.replaceChildren(...info.models.map((m) => el("option", { value: m })));
    if (!keepModel) model.value = status.connected && status.provider === info.id ? status.model : info.defaultModel;
    stays.textContent = LH.keyStays(info.label);
    key.placeholder = status.connected && status.provider === info.id && status.masked ? LH.keySavedPlaceholder(status.masked) : LH.keyPlaceholder;
  }
  provider.addEventListener("change", () => fillProvider(false));
  fillProvider(false);

  function showStatus() {
    said.className = status.connected ? "status ok" : "status";
    said.textContent = status.connected ? LH.connected(status.label, status.masked ?? "") : LH.notConnectedYet;
    remove.style.display = status.connected ? "" : "none";
    start.disabled = !status.connected && !running;
  }

  const test = button(LH.testAndSave, async () => {
    test.disabled = true;
    said.className = "status";
    said.textContent = LH.testing;
    const reply = (await chrome.runtime
      .sendMessage({ type: "venn.ai.test", provider: provider.value, apiKey: key.value, model: model.value })
      .catch(() => undefined)) as AiTestReply | undefined;
    test.disabled = false;
    if (!reply) return void (said.textContent = LH.noAnswer);
    if (!reply.ok) return void (said.textContent = reply.message);
    key.value = "";
    status = reply.status;
    fillProvider(true);
    showStatus();
  }, "primary");
  const remove = button(LH.remove, async () => {
    await chrome.runtime.sendMessage({ type: "venn.ai.remove" }).catch(() => undefined);
    status = { connected: false };
    fillProvider(false);
    showStatus();
    said.textContent = LH.removed;
  });

  const jobAd = el("textarea", { placeholder: LH.jobAdPlaceholder, maxLength: JOB_AD_MAX_CHARS, rows: 4 });
  jobAd.value = ((await chrome.storage.local.get(JOB_AD_KEY))[JOB_AD_KEY] as string | undefined) ?? "";
  let jobAdTimer: ReturnType<typeof setTimeout> | undefined;
  const saveJobAd = () => {
    clearTimeout(jobAdTimer);
    const v = jobAd.value.trim();
    void (v ? chrome.storage.local.set({ [JOB_AD_KEY]: v }) : chrome.storage.local.remove(JOB_AD_KEY));
  };
  jobAd.addEventListener("input", () => {
    clearTimeout(jobAdTimer);
    jobAdTimer = setTimeout(saveJobAd, 400);
  });
  jobAd.addEventListener("change", saveJobAd);

  const startSaid = p("", "status");
  const start = button(running ? LH.stop : LH.start, async () => {
    start.disabled = true;
    if (running) {
      await ask({ type: "vm-livehelp-stop" });
      running = false;
      start.textContent = LH.start;
      startSaid.className = "status";
      startSaid.textContent = LH.stopped;
    } else if (!(await onMeetCall())) {
      startSaid.textContent = LH.openCall;
    } else {
      startSaid.className = "status";
      startSaid.textContent = LH.starting;
      const reply = await ask<{ ok: true; mode: "practice" | "real" } | { error: string }>({ type: "vm-livehelp-start" });
      if (!reply) startSaid.textContent = LH.noCall;
      else if ("error" in reply) startSaid.textContent = reply.error;
      else {
        running = true;
        start.textContent = LH.stop;
        startSaid.className = "status ok";
        startSaid.textContent = reply.mode === "practice" ? LH.startedPractice : LH.startedReal;
      }
    }
    showStatus();
  }, "primary wide");
  showStatus();

  const connect = el("details", {},
    el("summary", { textContent: LH.connectTitle }),
    el("label", {}, LH.provider, provider),
    note,
    el("label", {}, LH.key, key),
    keyLink,
    el("label", {}, LH.model, model, models),
    el("div", { cls: "row" }, test, remove),
    stays,
  );
  connect.open = !status.connected;
  connect.classList.add("connect");

  return el("div", { cls: "livehelp" },
    el("hr"),
    el("h2", { textContent: LH.title }),
    p(LH.explain, "muted"),
    connect,
    said,
    el("label", {}, LH.jobAd, jobAd),
    start,
    startSaid,
  );
}

async function liveHelpScreen(back: () => void) {
  const live = await liveHelpSection();
  screen(live, button("Back", back));
}

async function coachScreen() {
  const status = p("", "status");
  const go = button("Create the room", () => void createRoom("interview", undefined, status, go), "primary wide");
  screen(
    el("h2", { textContent: "Practise with a coach" }),
    await deckPicker(INTERVIEW_TEMPLATES, INTERVIEW_TEMPLATES.map((t) => t.id)),
    el("label", {}, "Your name", await nameField()),
    go,
    status,
    p("You'll get a code to give your coach.", "muted"),
    button("Back", () => void interviewScreen()),
  );
}

async function soloScreen() {
  const selectedId = (await chrome.storage.local.get(SELECTED_DECK_KEY))[SELECTED_DECK_KEY] as string | undefined;
  const rounds = ((await chrome.storage.local.get(FADE_ROUND_KEY))[FADE_ROUND_KEY] as Record<string, number> | undefined) ?? {};
  const round = el("select");
  const labels = ["Round 1: my notes in full", "Round 2: a few words of each", "Round 3: the outline only", "Round 4: titles only"];
  labels.forEach((t, i) => round.append(el("option", { value: String(i + 1), textContent: t })));
  round.value = String(Math.min(rounds[selectedId ?? ""] ?? 1, 4));
  round.addEventListener("change", async () => {
    const id = (await chrome.storage.local.get(SELECTED_DECK_KEY))[SELECTED_DECK_KEY] as string | undefined;
    if (!id) return;
    const all = ((await chrome.storage.local.get(FADE_ROUND_KEY))[FADE_ROUND_KEY] as Record<string, number> | undefined) ?? {};
    await chrome.storage.local.set({ [FADE_ROUND_KEY]: { ...all, [id]: Number(round.value) } });
  });
  screen(
    el("h2", { textContent: "Just my notes" }),
    await deckPicker(INTERVIEW_TEMPLATES, INTERVIEW_TEMPLATES.map((t) => t.id)),
    el("label", {}, "How much of them to show", round),
    p("Your stories sit under the webcam and show less each round, until you don't need them. No room, no server: nothing leaves this computer.", "muted"),
    button("Back", () => void interviewScreen()),
  );
}

function inCall(call: { kind: CallKind; code: string; role: "host" | "guest" }) {
  const label = call.kind === "lesson" ? "Lesson" : call.kind === "interview" ? "Interview practice" : "Shared layer";
  const kids: (Node | string)[] = [el("h2", { textContent: `${label} · you're in` })];
  if (call.role === "host") {
    const who = call.kind === "lesson" ? "your student" : call.kind === "interview" ? "your coach" : "the other side";
    kids.push(el("div", { cls: "box" }, p(`Give this code to ${who}:`, "muted"), el("div", { cls: "bigcode", textContent: call.code })));
    if (call.kind === "lesson") {
      const copy = button("Copy the student's link and code", async () => {
        await navigator.clipboard.writeText(`${STUDENT_GUIDE_URL}\nCode: ${call.code}`);
        copy.textContent = "Copied";
      }, "wide");
      kids.push(p(`New to VennMeet? The student installs it from ${STUDENT_GUIDE_URL.replace("https://", "")} first.`, "muted"), copy);
    }
  } else {
    kids.push(p(`Room ${call.code}. Nothing else to do.`, "muted"));
  }
  if (call.kind === "interview") kids.push(button(LH.openSettings, () => void liveHelpScreen(() => void render()), "wide"));
  kids.push(button("Leave", async () => {
    await ask({ type: "vm-leave" });
    home();
  }));
  screen(...kids);
}

// ---------- footer: the editors, and Advanced ----------

function footer(): HTMLElement {
  const links = el("div", { cls: "links" },
    button("Your notes (decks)", () => chrome.runtime.openOptionsPage()),
    button("Lessons", () => void chrome.tabs.create({ url: chrome.runtime.getURL("lessons.html") })),
    button("Your key", () => void keyScreen()),
    button(LH.title, () => void liveHelpScreen(() => void render())),
  );

  const server = el("input", { placeholder: "https://relay.vennmeet.dev" });
  const said = p("", "status");
  void chrome.storage.local.get(RELAY_KEY).then((r) => {
    server.value = (r[RELAY_KEY] as string | undefined) ?? "";
  });
  const save = button("Save", async () => {
    const s = server.value.trim();
    if (s && !parseRelay(s)) return void (said.textContent = "That address can't be used. It must start with https:// (http:// works only for localhost).");
    if (s) await chrome.storage.local.set({ [RELAY_KEY]: s });
    else await chrome.storage.local.remove(RELAY_KEY);
    said.textContent = "Saved. Rooms you open from now on use it.";
  });
  const standard = button("Use the standard server", async () => {
    server.value = "";
    await chrome.storage.local.remove(RELAY_KEY);
    said.textContent = "Using the standard server.";
  });
  const advanced = el("details", {}, el("summary", { textContent: "Advanced" }), el("label", {}, "Server", server), el("div", { cls: "row" }, save, standard), said);
  return el("div", {}, el("hr"), links, advanced);
}

void render();
