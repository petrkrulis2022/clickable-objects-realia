import type { ClientMessage, ServerMessage } from "@realia/shared";

const INITIAL_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 8000;

export interface WsClientOptions {
  /** The address to open, asked before every attempt: a room being created has no code until the relay gives it one. */
  url: () => string;
  /** The join sent on every (re)connect, re-syncing the full room state. */
  join: () => ClientMessage;
  onMessage: (msg: ServerMessage) => void;
  /** Called when a connection closes; return false to stop reconnecting (a code that matches no room, a full room). */
  onClose?: (code: number) => boolean;
}

export interface WsClient {
  send(msg: ClientMessage): void;
  destroy(): void;
}

/**
 * Reconnects with exponential backoff and re-joins (re-syncing full
 * room state) on every reconnect, per docs/PRD.md, "4. Relay and live
 * sync". Deployed over meet.google.com this must be wss with a real
 * certificate; ws:// only survives mixed-content rules on localhost.
 */
export function connect(opts: WsClientOptions): WsClient {
  let ws: WebSocket | null = null;
  let destroyed = false;
  let backoffMs = INITIAL_BACKOFF_MS;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

  function send(msg: ClientMessage) {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }

  function open() {
    const socket = new WebSocket(opts.url());
    ws = socket;

    socket.addEventListener("open", () => {
      backoffMs = INITIAL_BACKOFF_MS;
      send(opts.join());
    });

    socket.addEventListener("message", (e) => {
      try {
        const msg = JSON.parse(e.data as string) as ServerMessage;
        opts.onMessage(msg);
      } catch {
        // ignore malformed frames
      }
    });

    socket.addEventListener("close", (e) => {
      if (socket !== ws || destroyed) return;
      if (opts.onClose && !opts.onClose(e.code)) {
        destroyed = true;
        return;
      }
      scheduleReconnect();
    });
    socket.addEventListener("error", () => socket.close());
  }

  function scheduleReconnect() {
    if (destroyed) return;
    reconnectTimer = setTimeout(() => {
      backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS);
      open();
    }, backoffMs);
  }

  open();

  return {
    send,
    destroy() {
      destroyed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    },
  };
}
