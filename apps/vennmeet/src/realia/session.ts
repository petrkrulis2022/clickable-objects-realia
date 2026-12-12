import type { Role, ServerMessage, StageObject, TeacherLesson } from "@realia/shared";
import { attachCardsController, type CardsController } from "./cards";
import { attachDragController, type DragController } from "./drag";
import { mountOverlay, type OverlayHandle } from "./overlay";
import { getSelectedPackId, rememberLessonLink } from "./pack";
import { relayReady, relayUploadKey, relayWs } from "./relayConfig";
import { onShareChange } from "./shareWatcher";
import { attachTeacherPanel, type TeacherPanelController } from "./teacherPanel";
import { connect, type WsClient } from "./ws";

export interface Session {
  destroy(): void;
}

/** Create a lesson room (this browser hosts it: the teacher), or join one with its code (the student). */
export type LessonIntent = { type: "create"; packId?: string } | { type: "join"; code: string; hostKey?: string };

export interface SessionHooks {
  /** The room was created: its code, for the student, and the key that keeps the teacher's seat this browser's. */
  onHosting?: (code: string, hostKey: string) => void;
  /** The first state from the room: this browser is in it, in this role. */
  onJoined?: (role: Role, code: string) => void;
  /** The code matches no open room, or the room is full. The session has stopped. */
  onRefused?: (reason: "not-found" | "full" | "plan") => void;
  /** Where the stage goes on the page (the extension's one container). */
  parent?: HTMLElement;
}

/**
 * Plays whatever the ROOM is playing, entirely from the WebSocket. Roles come from the room: creating it makes
 * this browser the teacher, joining with the code makes it the student.
 *
 * Nothing is put on the page until the room's state arrives: no room, no stage.
 *
 * No pack is ever fetched here: a pack holds every answer, so a
 * student's browser must not have one. The relay sends each role only
 * what it may see — objects through the role filter, sentences and
 * feedback in verdicts, and to the teacher alone a "lesson" message
 * with the prompts and the answer key for the panel.
 */
export function startSession(intent: LessonIntent, hooks: SessionHooks = {}): Session {
  let destroyed = false;
  let cleanup: (() => void) | null = null;

  (async () => {
    const packId = intent.type === "create" ? (intent.packId ?? (await getSelectedPackId())) : undefined;
    await relayReady; // the relay address saved in this browser, or the production relay
    if (destroyed) return;

    let code: string | null = intent.type === "join" ? intent.code : null;
    let hostKey: string | undefined = intent.type === "join" ? intent.hostKey : undefined;
    let joinedOnce = false;
    let stateThisAttempt = false;

    const objects: StageObject[] = [];
    let ui: { overlay: OverlayHandle; drag: DragController; cards: CardsController } | null = null;
    let teacherPanel: TeacherPanelController | null = null;
    let panelPackId: string | null = null;
    let currentItemIndex = 0;

    // While this browser is sharing its screen the teacher's panel (the answer key) steps out of the way, and comes back after.
    let sharing = false;
    const stopShareWatch = onShareChange((on) => {
      sharing = on;
      teacherPanel?.setSharing(on);
    });

    function ensureUi() {
      if (ui) return ui;
      const overlay = mountOverlay(hooks.parent);
      const drag = attachDragController({
        overlay,
        objects,
        sendMove: (id, pos) => client.send({ type: "move", id, pos }),
        sendDrop: (id, zoneId) => client.send({ type: "drop", id, zoneId }),
      });
      const cards = attachCardsController({
        overlay,
        objects,
        sendReveal: (cardId, stage) => client.send({ type: "reveal", cardId, stage }),
      });
      ui = { overlay, drag, cards };
      return ui;
    }

    function showTeacherPanel(overlay: OverlayHandle, lesson: TeacherLesson) {
      if (teacherPanel && panelPackId === lesson.packId) return;
      teacherPanel?.destroy();
      panelPackId = lesson.packId;
      teacherPanel = attachTeacherPanel({
        overlay,
        lesson,
        initialItemIndex: currentItemIndex,
        onSetActivity: (itemIndex) => client.send({ type: "setActivity", packId: lesson.packId, itemIndex }),
        onMark: (itemIndex, verdict) => client.send({ type: "mark", itemIndex, verdict }),
      });
      teacherPanel.setSharing(sharing);
    }

    function handle(msg: ServerMessage) {
      if (msg.type === "hosting") {
        code = msg.code;
        hostKey = msg.hostKey;
        hooks.onHosting?.(msg.code, msg.hostKey);
        return;
      }
      if (msg.type === "state") {
        stateThisAttempt = true;
        const { overlay, drag } = ensureUi();
        objects.length = 0;
        objects.push(...Object.values(msg.state.objects));
        currentItemIndex = msg.state.activity?.itemIndex ?? 0;
        drag.setMyRole(msg.yourRole);
        overlay.setBackdrop(msg.state.backdrop);
        overlay.setObjects(objects);
        // The lost button is the student's; the ring is the teacher's. Neither sees the other's half.
        if (msg.yourRole === "student") overlay.showLostButton(() => client.send({ type: "lost" }));
        else overlay.setLostRing(msg.state.lost === true);
        if (!joinedOnce) {
          joinedOnce = true;
          code = msg.state.code;
          hooks.onJoined?.(msg.yourRole, msg.state.code);
        }
        return;
      }
      if (!ui) return; // nothing else means anything before the room's state
      switch (msg.type) {
        case "lesson":
          // Teacher only — the relay never sends this to the student.
          showTeacherPanel(ui.overlay, msg.lesson);
          if (msg.lesson.link) void rememberLessonLink(msg.lesson.packId, msg.lesson.link);
          break;
        case "patch":
          ui.drag.applyRemotePatch(msg.changed, msg.removed);
          if (msg.backdrop !== undefined) ui.overlay.setBackdrop(msg.backdrop);
          if (msg.lost !== undefined) ui.overlay.setLostRing(msg.lost); // only ever sent to the teacher
          break;
        case "peer":
          break;
        case "verdict":
          ui.drag.onVerdict(msg.id, msg.zoneId, msg.correct, msg.feedback);
          break;
        case "revealProgress":
          ui.overlay.setCardPeerProgress(msg.cardId, msg.stage);
          break;
        case "complete":
          // Arrives right after the patch that put the full stage in front of both people.
          ui.overlay.playReveal();
          break;
      }
    }

    // On Cloudflare the address routes the socket: /room/new creates a room (the relay picks the code),
    // /room/<CODE> joins one. The Node relay ignores the path and reads the join.
    const client: WsClient = connect({
      // Creating sends the teacher's key (with paid plans on, the relay needs one); joining never does.
      url: () => (code ? `${relayWs()}/room/${encodeURIComponent(code)}` : `${relayWs()}/room/new${relayUploadKey() ? `?k=${encodeURIComponent(relayUploadKey())}` : ""}`),
      join: () =>
        code
          ? { type: "join", code, ...(hostKey ? { hostKey } : {}) }
          : { type: "join", code: "", create: true, ...(packId ? { packId } : {}) },
      onMessage: handle,
      onClose: (closeCode) => {
        const reachedRoom = stateThisAttempt;
        stateThisAttempt = false;
        if (!reachedRoom && (closeCode === 4004 || closeCode === 4003 || closeCode === 4000 || closeCode === 4402)) {
          hooks.onRefused?.(closeCode === 4000 ? "full" : closeCode === 4402 ? "plan" : "not-found");
          return false;
        }
        return true; // anything else (a network drop, a relay restart, 4409: a code clash on create): try again
      },
    });

    cleanup = () => {
      stopShareWatch();
      client.destroy();
      teacherPanel?.destroy();
      ui?.cards.destroy();
      ui?.drag.destroy();
      ui?.overlay.destroy();
    };
    if (destroyed) cleanup();
  })();

  return {
    destroy: () => {
      destroyed = true;
      cleanup?.();
    },
  };
}
