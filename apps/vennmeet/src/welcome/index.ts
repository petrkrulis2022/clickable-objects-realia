import { looksLikeCode, normalizeCode, PENDING_CODE_KEY } from "../content/call";

// The one screen after install. It asks nothing: a code, if someone sent one, and that's all. The code is kept
// for a few hours and the Google Meet call joins its room by itself (src/content/index.ts, claimPending) — at once
// if the call is already open, otherwise as soon as it is.

const form = document.getElementById("f") as HTMLFormElement;
const input = document.getElementById("code") as HTMLInputElement;
const said = document.getElementById("said")!;

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const code = normalizeCode(input.value);
  if (!looksLikeCode(code)) {
    said.className = "no";
    said.textContent = "A code has six letters and numbers. Check it with the person who sent it.";
    return;
  }
  await chrome.storage.local.set({ [PENDING_CODE_KEY]: { code, at: Date.now() } });
  said.className = "ok";
  said.textContent = "Done. Open your Google Meet call (or go back to it) and you're in.";
});
// For hosts only, in the browser's language (public/_locales). A student can ignore it.
document.getElementById("host-hint")!.textContent =
  chrome.i18n?.getMessage("welcomeHostHint") || "Hosting a lesson or a call? Use the VennMeet icon in your toolbar.";
input.focus();
