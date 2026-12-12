import type { ClientMessage, Id, ServerMessage, SharedCard, SharedRoom } from "@vennmeet/shared";
import { relayWsBase, savedHostKey, sharedLayerUrl } from "./relayConfig";

// The relay is https://relay.vennmeet.dev unless the popup's Advanced setting says otherwise (relayConfig.ts).
// Proposing opens /shared/new and the relay picks the code; joining, and every reconnect after a room exists,
// opens /shared/<CODE>.
const INITIAL_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 8000;

// Close codes the relay uses before a room is reached.
const ROOM_NOT_FOUND = 4004;
const ROOM_FULL = 4000;
/** The relay's "creating a room needs a plan" (paid plans on, no working key). */
const PLAN_NEEDED = 4402;

export interface SharedSessionCallbacks {
  onRoom: (room: SharedRoom, you: string) => void;
  onPatch: (changed: SharedCard[], removed: Id[]) => void;
  onPresent: (present: SharedRoom["present"]) => void;
  onDisconnected: () => void;
  /** The room this session was in no longer exists on the relay (e.g. a full relay restart) — reconnect keeps retrying, but the content script surfaces this so the UI can offer re-proposing rather than hanging silently. */
  onRoomLost: () => void;
  /** The room already has as many people as it takes. The session stops: retrying would not help. */
  onRoomFull?: () => void;
  /** Creating a room needs a VennMeet plan and this host has no working key. The session stops. */
  onPlanNeeded?: () => void;
}

export interface SharedSession {
  send(msg: ClientMessage): void;
  destroy(): void;
}

/** For tests: the socket class and where the relay is. */
export interface SharedSessionDeps {
  WebSocket?: typeof WebSocket;
  relayBase?: () => Promise<string>;
  hostKey?: () => Promise<string>;
}

/**
 * CRITICAL (docs/SPEC-VENNMEET.md, "5. The relay and the shared
 * layer"): "when no shared layer is open, the extension must open no
 * socket at all - not an idle one." This function is the ONLY place a
 * WebSocket to the relay is ever constructed, and it only runs when
 * explicitly called — propose or join, a direct user action. Nothing
 * calls this eagerly on page load.
 */
export function startSharedSession(
  name: string,
  initial: { type: "propose" } | { type: "join"; code: string },
  callbacks: SharedSessionCallbacks,
  deps: SharedSessionDeps = {},
): SharedSession {
  const Socket = deps.WebSocket ?? WebSocket;
  const relayBase = deps.relayBase ?? relayWsBase;
  const hostKey = deps.hostKey ?? savedHostKey;
  let ws: WebSocket | null = null;
  let destroyed = false;
  let backoffMs = INITIAL_BACKOFF_MS;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  // After the first successful join, reconnects always rejoin by code
  // (re-"propose"-ing on every reconnect would hand out a new code
  // each time, stranding whoever already has the old one).
  let rejoinCode: string | null = initial.type === "join" ? initial.code : null;
  let gotRoomThisAttempt = false;

  function send(msg: ClientMessage) {
    if (ws && ws.readyState === Socket.OPEN) ws.send(JSON.stringify(msg));
  }

  async function open() {
    gotRoomThisAttempt = false;
    const intent = rejoinCode ? { type: "join" as const, code: rejoinCode } : { type: "propose" as const };
    const url = sharedLayerUrl(await relayBase(), intent, intent.type === "propose" ? await hostKey() : "");
    if (destroyed) return; // left while the address was being read
    const socket = new Socket(url);
    ws = socket;

    socket.addEventListener("open", () => {
      backoffMs = INITIAL_BACKOFF_MS;
      if (rejoinCode) send({ type: "join", code: rejoinCode, name });
      else send({ type: "propose", name });
    });

    socket.addEventListener("message", (e) => {
      const msg = JSON.parse(e.data as string) as ServerMessage;
      if (msg.type === "room") {
        gotRoomThisAttempt = true;
        rejoinCode = msg.room.code;
        callbacks.onRoom(msg.room, msg.you);
      } else if (msg.type === "patch") {
        callbacks.onPatch(msg.changed, msg.removed);
      } else if (msg.type === "present") {
        callbacks.onPresent(msg.present);
      }
    });

    socket.addEventListener("close", (e) => {
      if (socket !== ws) return; // an earlier socket, already replaced
      if (e.code === ROOM_FULL && !gotRoomThisAttempt) {
        destroyed = true;
        callbacks.onRoomFull?.();
        return;
      }
      if (e.code === PLAN_NEEDED && !gotRoomThisAttempt) {
        destroyed = true;
        callbacks.onPlanNeeded?.();
        return;
      }
      if (e.code === ROOM_NOT_FOUND && !gotRoomThisAttempt) callbacks.onRoomLost();
      scheduleReconnect();
    });
    socket.addEventListener("error", () => socket.close());
  }

  function scheduleReconnect() {
    if (destroyed) return;
    callbacks.onDisconnected();
    reconnectTimer = setTimeout(() => {
      backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS);
      void open();
    }, backoffMs);
  }

  void open();

  return {
    send,
    destroy: () => {
      destroyed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      send({ type: "leave" });
      ws?.close();
    },
  };
}
