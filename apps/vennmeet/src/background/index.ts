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
