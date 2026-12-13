import { LIVE_HELP_PORT, type AiRequest, type AnswerMessage, type AskMessage } from "../aiProtocol";
import { loadAi, removeAi, saveAi, statusOf } from "./aiConnection";
import { answerQuestion, testAndSave } from "./liveHelpAi";

// Service worker.
//
// After install, one screen: "You're set up. If someone sent you a code, enter it here." (welcome.html). It asks
// nothing else; roles come from the room.
chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install") void chrome.tabs.create({ url: chrome.runtime.getURL("welcome.html") });
});

// Forwards the "toggle-layer" command (manifest.json commands) to the active tab's content script — the one hotkey,
// registered through manifest commands so it never competes with Meet's own shortcuts (docs/SPEC-VENNMEET.md).
chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "toggle-layer") return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id !== undefined) {
    chrome.tabs.sendMessage(tab.id, { type: "toggle-layer" }).catch(() => {
      /* no content script on this tab (not a Meet call) */
    });
  }
});

// ---------- Live help: the applicant's own AI, called from here only ----------
//
// The key lives in chrome.storage.local and is read only here, then sent to the provider the applicant chose
// (all six answer browser calls with CORS headers, so no extra permission is needed). The Meet tab asks one
// question per port and gets the reply streamed back; it never sees the key. The popup tests and saves a key.

/** Extension pages (the popup) as opposed to the content script in a Meet tab. */
function fromExtensionPage(sender: chrome.runtime.MessageSender): boolean {
  return sender.id === chrome.runtime.id && (sender.url ?? "").startsWith(chrome.runtime.getURL(""));
}

function fromMeetTab(sender: chrome.runtime.MessageSender | undefined): sender is chrome.runtime.MessageSender & { tab: chrome.tabs.Tab & { id: number } } {
  return !!sender && sender.id === chrome.runtime.id && sender.tab?.id !== undefined && (sender.url ?? "").startsWith("https://meet.google.com/");
}

chrome.runtime.onMessage.addListener((msg: AiRequest, sender, sendResponse) => {
  switch (msg?.type) {
    case "venn.ai.status":
      // The popup may see the masked key; a Meet tab only learns whether, and to which provider, it's connected.
      void loadAi().then((conn) => sendResponse(statusOf(conn, fromExtensionPage(sender))));
      return true;
    case "venn.ai.test":
      if (!fromExtensionPage(sender)) return;
      void testAndSave(msg, { load: loadAi, save: saveAi }).then(sendResponse);
      return true;
    case "venn.ai.remove":
      if (!fromExtensionPage(sender)) return;
      void removeAi().then(() => sendResponse({ ok: true }));
      return true;
  }
});

/** The question each Meet tab is waiting on: a new one drops the one before. */
const current = new Map<number, AbortController>();

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== LIVE_HELP_PORT) return;
  if (!fromMeetTab(port.sender)) {
    port.disconnect();
    return;
  }
  const tabId = port.sender.tab.id;
  const ctrl = new AbortController();
  current.get(tabId)?.abort();
  current.set(tabId, ctrl);
  let open = true;
  let asked = false;

  port.onDisconnect.addListener(() => {
    open = false;
    ctrl.abort();
    if (current.get(tabId) === ctrl) current.delete(tabId);
  });
  port.onMessage.addListener((msg: AskMessage) => {
    if (msg?.type !== "ask" || asked) return;
    asked = true;
    const post = (m: AnswerMessage) => {
      if (open && !ctrl.signal.aborted) port.postMessage(m);
    };
    void answerQuestion(msg, ctrl.signal, post, { load: loadAi }).finally(() => {
      if (current.get(tabId) === ctrl) current.delete(tabId);
    });
  });
});
