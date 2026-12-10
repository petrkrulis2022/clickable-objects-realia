import { test } from "node:test";
import assert from "node:assert/strict";
import { onShareChange } from "./shareWatcher";

function fakeWindow() {
  const handlers = new Set<(e: MessageEvent) => void>();
  const win = {
    addEventListener: (_: "message", h: (e: MessageEvent) => void) => handlers.add(h),
    removeEventListener: (_: "message", h: (e: MessageEvent) => void) => handlers.delete(h),
    post: (data: unknown, source: unknown = win) => handlers.forEach((h) => h({ source, data } as unknown as MessageEvent)),
    count: () => handlers.size,
  };
  return win;
}

test("a share starting and ending is reported, in order", () => {
  const win = fakeWindow();
  const seen: boolean[] = [];
  onShareChange((s) => seen.push(s), win);
  win.post({ source: "realia-share-watcher", type: "share-start" });
  win.post({ source: "realia-share-watcher", type: "share-end" });
  assert.deepEqual(seen, [true, false]);
});

test("a message from the page itself, another extension, or another frame is ignored", () => {
  const win = fakeWindow();
  const seen: boolean[] = [];
  onShareChange((s) => seen.push(s), win);
  win.post({ type: "share-start" });
  win.post({ source: "venn-share-watcher", type: "share-start" }); // the other extension's marker is not ours
  win.post({ source: "realia-share-watcher", type: "share-start" }, {}); // posted from another window
  assert.deepEqual(seen, []);
});

test("stopping the listener stops the reports", () => {
  const win = fakeWindow();
  const seen: boolean[] = [];
  const stop = onShareChange((s) => seen.push(s), win);
  stop();
  win.post({ source: "realia-share-watcher", type: "share-start" });
  assert.deepEqual(seen, []);
  assert.equal(win.count(), 0);
});
