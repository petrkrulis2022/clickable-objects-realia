import { getSelectedPackId } from "../content/pack";
import { parseRelay, relayUrl, RELAY_KEY, STUDENT_GUIDE_URL, UPLOAD_KEY_KEY } from "../content/relayConfig";

const STORAGE_KEY = "roomCode";
/** True on the browser that pressed "Create a room": only that one is offered the student instructions. */
const CREATED_KEY = "realia.roomCreatedHere";

// Ambiguous characters (I, O, 0, 1) left out so a code is easy to read aloud.
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function randomCode(): string {
  let out = "";
  for (let i = 0; i < 6; i++) {
    out += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return out;
}

const codeDisplay = document.getElementById("code-display")!;
const createBtn = document.getElementById("create-btn")!;
const joinInput = document.getElementById("join-input") as HTMLInputElement;
const joinBtn = document.getElementById("join-btn")!;
const statusEl = document.getElementById("status")!;
const leaveBtn = document.getElementById("leave-btn") as HTMLButtonElement | null;
const studentLink = document.getElementById("student-link") as HTMLElement | null;
const studentUrl = document.getElementById("student-url") as HTMLInputElement | null;
const copyLink = document.getElementById("copy-link") as HTMLButtonElement | null;

if (studentUrl) studentUrl.value = STUDENT_GUIDE_URL;

function render(code: string | undefined, created = false) {
  codeDisplay.textContent = code ?? "—";
  if (leaveBtn) leaveBtn.hidden = !code;
  if (studentLink) studentLink.hidden = !(code && created);
  statusEl.textContent = code
    ? "Open a Google Meet call — this device joins that room automatically."
    : "Create a room, or join one with a code from your teacher.";
}

chrome.storage.local.get([STORAGE_KEY, CREATED_KEY], (result) => render(result[STORAGE_KEY], result[CREATED_KEY] === true));

createBtn.addEventListener("click", () => {
  const code = randomCode();
  chrome.storage.local.set({ [STORAGE_KEY]: code, [CREATED_KEY]: true }, () => render(code, true));
});

// Leaving takes the stage off this device's Meet at once — the content script
// sees the code go and tears the session down. No reload, so a call stays up.
leaveBtn?.addEventListener("click", () => {
  chrome.storage.local.remove([STORAGE_KEY, CREATED_KEY], () => render(undefined));
});

joinBtn.addEventListener("click", () => {
  const code = joinInput.value.trim().toUpperCase();
  if (!code) return;
  chrome.storage.local.set({ [STORAGE_KEY]: code, [CREATED_KEY]: false }, () => render(code));
});

copyLink?.addEventListener("click", () => {
  void navigator.clipboard
    .writeText(STUDENT_GUIDE_URL)
    .then(() => {
      copyLink.textContent = "Copied";
      setTimeout(() => (copyLink.textContent = "Copy"), 1800);
    })
    .catch(() => studentUrl?.select());
});

// Which lesson a room created from here will play — so the teacher can check before sharing the code.
const lessonEl = document.getElementById("lesson");
void (async () => {
  const packId = await getSelectedPackId();
  let title = packId;
  try {
    // The lesson list: ids and titles only — a lesson's file is never read here.
    const res = await fetch(await relayUrl("/packs"));
    if (res.ok) title = ((await res.json()) as { packs: { id: string; title: string }[] }).packs.find((p) => p.id === packId)?.title ?? packId;
  } catch {
    /* relay not reachable: show the id */
  }
  if (lessonEl) lessonEl.textContent = `Lesson for a new room: ${title}`;
})();

const planBtn = document.getElementById("plan-btn");
planBtn?.addEventListener("click", () => chrome.runtime.openOptionsPage());

// --- Advanced: a different server, and the key for saving lessons on one that asks for it.
const relayInput = document.getElementById("relay-input") as HTMLInputElement | null;
const keyInput = document.getElementById("key-input") as HTMLInputElement | null;
const advStatus = document.getElementById("adv-status");
const say = (text: string) => {
  if (advStatus) advStatus.textContent = text;
};

chrome.storage.local.get([RELAY_KEY, UPLOAD_KEY_KEY], (r) => {
  if (relayInput) relayInput.value = typeof r[RELAY_KEY] === "string" ? (r[RELAY_KEY] as string) : "";
  if (keyInput) keyInput.value = typeof r[UPLOAD_KEY_KEY] === "string" ? (r[UPLOAD_KEY_KEY] as string) : "";
});

document.getElementById("save-adv")?.addEventListener("click", () => {
  const typed = relayInput?.value.trim() ?? "";
  const parsed = typed ? parseRelay(typed) : null;
  if (typed && !parsed) {
    say("That address can't be used. It must start with https:// (http:// works only for localhost).");
    return;
  }
  const key = keyInput?.value.trim() ?? "";
  const set: Record<string, string> = {};
  const remove: string[] = [];
  if (parsed) set[RELAY_KEY] = parsed.http;
  else remove.push(RELAY_KEY);
  if (key) set[UPLOAD_KEY_KEY] = key;
  else remove.push(UPLOAD_KEY_KEY);
  chrome.storage.local.set(set, () => chrome.storage.local.remove(remove, () => say("Saved. Rooms you open from now on use it.")));
});

document.getElementById("reset-adv")?.addEventListener("click", () => {
  chrome.storage.local.remove([RELAY_KEY], () => {
    if (relayInput) relayInput.value = "";
    say("Using the standard server.");
  });
});
