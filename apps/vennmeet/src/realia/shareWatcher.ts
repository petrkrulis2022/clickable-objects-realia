// Listens for the MAIN-world share watcher's postMessage (the only channel between
// the page's world and this one). Same as Venn's: it filters by source and marker, so
// the host page's own messages can't trigger it. It only ever REPORTS that a share
// started or ended, so the teacher's answer-key panel can step out of the way.
const MARKER = "realia-share-watcher";

interface MessageTarget {
  addEventListener(type: "message", handler: (e: MessageEvent) => void): void;
  removeEventListener(type: "message", handler: (e: MessageEvent) => void): void;
}

export function onShareChange(cb: (sharing: boolean) => void, target: MessageTarget = window): () => void {
  function handler(e: MessageEvent) {
    if (e.source !== (target as unknown)) return;
    if (e.data?.source !== MARKER) return;
    if (e.data.type === "share-start") cb(true);
    else if (e.data.type === "share-end") cb(false);
  }
  target.addEventListener("message", handler);
  return () => target.removeEventListener("message", handler);
}
