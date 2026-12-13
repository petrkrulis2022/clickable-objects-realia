import type { Deck } from "@vennmeet/shared";
import { startSession as startLessonSession, type LessonIntent, type Session as LessonSession } from "../realia/session";
import { onShareChange } from "../realia/shareWatcher";
import {
  CALLS_KEY,
  callForPath,
  freshPendingCode,
  isMeetCallPath,
  looksLikeCode,
  normalizeCode,
  PENDING_CODE_KEY,
  roomTypeOf,
  withCall,
  type CallKind,
  type CallRecord,
  type Calls,
  type PendingCode,
} from "./call";
import { chooseDeck, DECKS_KEY, SELECTED_DECK_KEY } from "./deckSource";
import { FADE_ROUND_KEY, fadeDeck, isPracticeDeck } from "./fade";
import { openingCards, sharedPartner } from "./sharedCards";
import { HARDCODED_DECK } from "./hardcodedDeck";
import { mountLayer, type LayerHandle } from "./layer";
import { aiStatus, startLiveHelp, type LiveHelpHandle } from "./liveHelpRun";
import { liveHelpMode } from "./liveHelpState";
import { detectPlatform } from "./platform";
import { loadLayerPrefs, saveLayerPrefs } from "./prefs";
import { mountSharedLayer, type SharedLayerHandle } from "./sharedLayerView";
import { startSharedSession, type SharedSession } from "./sharedSession";
import { LIVE_HELP as LIVE_HELP_COPY } from "../copy";

// The one content script of VennMeet. Three things can be on a call, each only when it is in use:
//   - the private panel: your own deck, under the webcam, when you have chosen one (nothing otherwise);
//   - Realia, the shared interactive layer of a lesson: the stage both people see and move, and the teacher's panel;
//   - the shared layer of a meeting or a coached interview: cards both people see.
// A call has at most one room. Roles come from the room: whoever creates it is the host, whoever joins with the
// code is the guest. Nothing opens a connection until someone creates or joins a room (docs/SPEC-VENNMEET.md).
// Everything VennMeet puts on the page sits in one container, #vennmeet, which isn't there until it is needed.

const NAME_KEY = "venn.myName";
const path = location.pathname.replace(/\/+$/, "") || "/";

type Reply = { code: string; kind: CallKind; role: "host" | "guest" } | { error: string };
const NOT_FOUND = "That code doesn't match an open room. Check it with the person who sent it.";
/** With paid plans on, a host without a working key: where to get one. Guests never see this. */
const PLAN_NEEDED = "Starting a room needs a VennMeet plan. Try it free for 14 days at vennmeet.dev, then add your key under Your key in this popup.";

let container: HTMLElement | null = null;
function ui(): HTMLElement {
  if (!container) {
    container = document.createElement("div");
    container.id = "vennmeet";
    document.body.appendChild(container);
  }
  return container;
}

let isSharing = false;

// --- The private panel, and the shared layer that lives in the same root ---

let layer: LayerHandle | null = null;
let shared: SharedLayerHandle | null = null;
let layerReady: Promise<LayerHandle> | null = null;
let deck: Deck | null = null;

function ensureLayer(): Promise<LayerHandle> {
  if (layerReady) return layerReady;
  layerReady = (async () => {
    const platform = detectPlatform();
    const prefs = await loadLayerPrefs(platform);
    const l = mountLayer(ui());
    l.setPrefs(prefs);
    l.setPanelVisible(false); // until a deck is shown
    l.setSharing(isSharing);

    l.onChecklistToggle(async (cardId, itemIndex) => {
      if (!deck) return;
      const card = deck.sections.flatMap((s) => s.cards).find((c) => c.id === cardId);
      if (card?.kind !== "checklist" || !card.items[itemIndex]) return;
      card.items[itemIndex].done = !card.items[itemIndex].done;
      await saveDeck(deck);
    });
    // "Private layer: on close, offer the three-field debrief... and save it to the deck" (docs/SPEC-VENNMEET.md, 6).
    l.onEndSession(async (debrief) => {
      if (!debrief || !deck) return;
      deck.debrief = debrief;
      await saveDeck(deck);
    });
    l.onCollapseChange((collapsed) => {
      prefs.collapsed.private = collapsed;
      void saveLayerPrefs(platform, prefs);
    });
    l.onSizeChange((size) => {
      prefs.sizePx = size;
      void saveLayerPrefs(platform, prefs);
    });
    l.onPositionChange((pos) => {
      prefs.posPx = pos;
      void saveLayerPrefs(platform, prefs);
    });

    shared = mountSharedLayer(l.root, {
      onMove: (id, pos) => sharedSession?.send({ type: "move", id, pos }),
      onPut: (card) => sharedSession?.send({ type: "put", card }),
      onPin: (id) => sharedSession?.send({ type: "pin", id }),
      onRemove: (id) => sharedSession?.send({ type: "remove", id }),
    });
    layer = l;
    return l;
  })();
  return layerReady;
}

/** Saves ticks and the debrief back to the deck they belong to. */
async function saveDeck(d: Deck): Promise<void> {
  const decks = ((await chrome.storage.local.get(DECKS_KEY))[DECKS_KEY] as Record<string, Deck> | undefined) ?? {};
  if (!decks[d.id]) return; // deleted in the editor meanwhile
  await chrome.storage.local.set({ [DECKS_KEY]: { ...decks, [d.id]: { ...d, updatedAt: new Date().toISOString() } } });
}

/** The private panel shows the deck chosen in the popup, and nothing at all when none is. */
async function refreshDeck(): Promise<void> {
  const r = await chrome.storage.local.get([DECKS_KEY, SELECTED_DECK_KEY, FADE_ROUND_KEY]);
  const chosen = chooseDeck(r[DECKS_KEY] as Record<string, Deck> | undefined, r[SELECTED_DECK_KEY] as string | null | undefined, HARDCODED_DECK);
  if (!chosen.stored) {
    deck = null;
    layer?.setPanelVisible(false);
    return;
  }
  deck = chosen.deck;
  const rounds = (r[FADE_ROUND_KEY] as Record<string, number> | undefined) ?? {};
  const l = await ensureLayer();
  l.setDeck(isPracticeDeck(deck) ? fadeDeck(deck, rounds[deck.id] ?? 1) : deck);
  l.setPanelVisible(true);
}

// --- The call's room ---

let call: CallRecord | null = null;
let lesson: LessonSession | null = null;
let sharedSession: SharedSession | null = null;
let hasSharedRoom = false;
/** People in this call's VennMeet room, you included: an interview room counts as practice only once the coach is in. */
let roomPeople = 0;

async function saveCall(c: CallRecord | null): Promise<void> {
  const r = await chrome.storage.local.get(CALLS_KEY);
  await chrome.storage.local.set({ [CALLS_KEY]: withCall(r[CALLS_KEY] as Calls | undefined, path, c, Date.now()) });
}

function updateSharedVisibility() {
  shared?.setOpen(hasSharedRoom && !isSharing);
}

function once(respond?: (r: Reply) => void) {
  let done = false;
  return (r: Reply) => {
    if (done) return;
    done = true;
    respond?.(r);
  };
}

function leaveCall() {
  lesson?.destroy();
  lesson = null;
  sharedSession?.destroy();
  sharedSession = null;
  hasSharedRoom = false;
  roomPeople = 0;
  updateSharedVisibility();
  if (call) void saveCall(null);
  call = null;
}

function startLesson(intent: LessonIntent, respond?: (r: Reply) => void) {
  const reply = once(respond);
  const me = startLessonSession(intent, {
    parent: ui(),
    onHosting: (code, hostKey) => {
      call = { kind: "lesson", code, role: "host", hostKey, at: Date.now() };
      void saveCall(call);
      reply({ code, kind: "lesson", role: "host" });
    },
    onJoined: (role, code) => {
      if (intent.type !== "join") return; // a new room answers with its code in onHosting
      const host = role === "teacher" && !!intent.hostKey;
      call = { kind: "lesson", code, role: host ? "host" : "guest", ...(host ? { hostKey: intent.hostKey } : {}), at: Date.now() };
      void saveCall(call);
      reply({ code, kind: "lesson", role: call.role });
    },
    onRefused: (reason) => {
      if (lesson === me) leaveCall();
      reply({ error: reason === "full" ? "That lesson already has a teacher and a student." : reason === "plan" ? PLAN_NEEDED : NOT_FOUND });
    },
  });
  lesson = me;
}

function startShared(intent: { type: "propose" } | { type: "join"; code: string }, kind: CallKind, role: "host" | "guest", name: string, respond?: (r: Reply) => void) {
  const reply = once(respond);
  void ensureLayer().then(() => {
    shared?.setMyName(name);
    let opened = false;
    const me = startSharedSession(name, intent, {
      onRoom: (room) => {
        hasSharedRoom = true;
        if (sharedSession === me) roomPeople = room.present.length;
        updateSharedVisibility();
        shared?.setRoom(room);
        // The room you just created starts with the shared half of your notes (the Client meeting agenda),
        // once: not on a reconnect, and never into a room that already has cards.
        if (intent.type === "propose" && !opened && Object.keys(room.cards).length === 0) void putOpeningCards(me);
        opened = true;
        if (call?.code !== room.code) {
          call = { kind, code: room.code, role, at: Date.now() };
          void saveCall(call);
        }
        reply({ code: room.code, kind, role });
      },
      onPatch: (changed, removed) => shared?.applyPatch(changed, removed),
      onPresent: (present) => {
        if (sharedSession === me) roomPeople = present.length;
        shared?.setPresent(present);
      },
      onDisconnected: () => {
        /* reconnects by itself */
      },
      // Rooms live only in the relay's memory: once one is gone it can't come back, so stop and say so.
      onRoomLost: () => {
        if (sharedSession === me) leaveCall();
        reply({ error: NOT_FOUND });
      },
      onRoomFull: () => {
        if (sharedSession === me) leaveCall();
        reply({ error: "That room is full." });
      },
      onPlanNeeded: () => {
        if (sharedSession === me) leaveCall();
        reply({ error: PLAN_NEEDED });
      },
    });
    sharedSession = me;
  });
}

async function putOpeningCards(session: SharedSession) {
  const r = await chrome.storage.local.get([DECKS_KEY, SELECTED_DECK_KEY]);
  const decks = (r[DECKS_KEY] as Record<string, Deck> | undefined) ?? {};
  const mine = decks[r[SELECTED_DECK_KEY] as string];
  for (const card of openingCards(sharedPartner(decks, mine))) session.send({ type: "put", card });
}

async function myName(fallback: string): Promise<string> {
  const n = (await chrome.storage.local.get(NAME_KEY))[NAME_KEY];
  return typeof n === "string" && n.trim() ? n.trim() : fallback;
}

/** A guest's whole path: a code, and nothing to answer. The code says which kind of room it is. */
async function joinWithCode(raw: string, respond?: (r: Reply) => void) {
  const code = normalizeCode(String(raw ?? ""));
  if (!looksLikeCode(code)) {
    respond?.({ error: "A code has six letters and numbers." });
    return;
  }
  leaveCall();
  if (roomTypeOf(code) === "lesson") startLesson({ type: "join", code }, respond);
  else startShared({ type: "join", code }, "meeting", "guest", await myName("Guest"), respond);
}

async function create(kind: CallKind, packId: string | undefined, respond: (r: Reply) => void) {
  leaveCall();
  if (kind === "lesson") startLesson({ type: "create", packId }, respond);
  else startShared({ type: "propose" }, kind, "host", await myName("Host"), respond);
}

// --- Live help: the applicant's own AI, with cues from their own stories (liveHelp.ts) ---

let liveHelp: LiveHelpHandle | null = null;
let liveHelpStarting: Promise<LiveHelpReply> | null = null;
type LiveHelpReply = { ok: true; mode: "practice" | "real" } | { error: string };

function currentLiveHelpMode() {
  return liveHelpMode(call?.kind, roomPeople);
}

/** Started from the popup, on the user's click. Nothing of it runs before that. */
function startLiveHelpHere(): Promise<LiveHelpReply> {
  if (liveHelp) return Promise.resolve({ ok: true, mode: liveHelp.mode() });
  if (liveHelpStarting) return liveHelpStarting;
  liveHelpStarting = (async (): Promise<LiveHelpReply> => {
    if (!isMeetCallPath(path)) return { error: LIVE_HELP_COPY.openCall };
    // Nothing is posted in the chat for an AI that isn't there.
    if (!(await aiStatus()).connected) return { error: LIVE_HELP_COPY.connectFirst };
    const l = await ensureLayer();
    const handle = await startLiveHelp({
      root: l.root,
      sharing: isSharing,
      mode: currentLiveHelpMode,
      onStop: () => {
        if (liveHelp === handle) liveHelp = null;
      },
    });
    liveHelp = handle;
    return { ok: true, mode: handle.mode() };
  })().finally(() => {
    liveHelpStarting = null;
  });
  return liveHelpStarting;
}

async function main() {
  console.log("[vennmeet] content script loaded on", location.href);

  // "On share start both layers disappear entirely... and toggle-layer does nothing" (docs/SPEC-VENNMEET.md, 3).
  onShareChange((sharing) => {
    isSharing = sharing;
    layer?.setSharing(sharing);
    liveHelp?.setSharing(sharing);
    updateSharedVisibility();
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    switch (msg?.type) {
      case "toggle-layer":
        if (!isSharing) layer?.toggleCollapse();
        return;
      case "vm-status":
        sendResponse({ call: call ? { kind: call.kind, code: call.code, role: call.role } : null, onCall: isMeetCallPath(path), liveHelp: !!liveHelp });
        return;
      case "vm-join":
        void joinWithCode(msg.code, sendResponse);
        return true; // answers when the room does
      case "vm-create":
        void create(msg.kind as CallKind, msg.packId, sendResponse);
        return true;
      case "vm-leave":
        leaveCall();
        sendResponse({ ok: true });
        return;
      case "vm-livehelp-start":
        void startLiveHelpHere().then(sendResponse);
        return true;
      case "vm-livehelp-stop":
        liveHelp?.stop();
        sendResponse({ ok: true });
        return;
    }
  });

  // Pick a different deck in the popup, edit it in the editor, or move to the next practice round: the panel follows.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[SELECTED_DECK_KEY] || changes[DECKS_KEY] || changes[FADE_ROUND_KEY]) void refreshDeck();
    // A code typed on the welcome page while this call is open.
    const pending = changes[PENDING_CODE_KEY]?.newValue as PendingCode | undefined;
    if (pending && !call && isMeetCallPath(path)) void claimPending();
  });

  await refreshDeck();

  // A reload of a call this browser was in rejoins the same room, in the same role.
  const r = await chrome.storage.local.get(CALLS_KEY);
  const existing = callForPath(r[CALLS_KEY] as Calls | undefined, path, Date.now());
  if (existing) {
    call = existing;
    if (roomTypeOf(existing.code) === "lesson") startLesson({ type: "join", code: existing.code, ...(existing.hostKey ? { hostKey: existing.hostKey } : {}) });
    else startShared({ type: "join", code: existing.code }, existing.kind, existing.role, await myName(existing.role === "host" ? "Host" : "Guest"));
  } else if (isMeetCallPath(path)) {
    await claimPending();
  }
}

/** The code typed on the welcome page, joined once, by the first call that sees it. */
async function claimPending() {
  const r = await chrome.storage.local.get(PENDING_CODE_KEY);
  const code = freshPendingCode(r[PENDING_CODE_KEY] as PendingCode | undefined, Date.now());
  if (!code) return;
  await chrome.storage.local.remove(PENDING_CODE_KEY);
  if (!call) await joinWithCode(code);
}

void main();
