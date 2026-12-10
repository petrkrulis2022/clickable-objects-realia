import type { ServerMessage, StageObject, TeacherLesson } from "@realia/shared";
import { attachCardsController } from "./cards";
import { attachDragController } from "./drag";
import { mountOverlay } from "./overlay";
import { getSelectedPackId, rememberLessonLink } from "./pack";
import { relayReady, relayWs } from "./relayConfig";
import { onShareChange } from "./shareWatcher";
import { attachTeacherPanel, type TeacherPanelController } from "./teacherPanel";
import { connect } from "./ws";

export interface Session {
  destroy(): void;
}

/**
 * Joins the room and plays whatever the ROOM is playing, entirely from
 * the WebSocket. The pack this browser has selected is sent with the
 * join and only matters if this join creates the room (the teacher,
 * joining first).
 *
 * No pack is ever fetched here: a pack holds every answer, so a
 * student's browser must not have one. The relay sends each role only
 * what it may see — objects through the role filter, sentences and
 * feedback in verdicts, and to the teacher alone a "lesson" message
 * with the prompts and the answer key for the panel.
 */
export function startSession(code: string): Session {
  let destroyed = false;
  let cleanup: (() => void) | null = null;

  (async () => {
    const selectedPackId = await getSelectedPackId();
    await relayReady; // the relay address saved in this browser, or the production relay
    if (destroyed) return;

    const overlay = mountOverlay();
    const objects: StageObject[] = [];
    let teacherPanel: TeacherPanelController | null = null;
    let panelPackId: string | null = null;
    let currentItemIndex = 0;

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

    // While this browser is sharing its screen the teacher's panel (the answer key) steps out of the way, and comes back after.
    let sharing = false;
    const stopShareWatch = onShareChange((on) => {
      sharing = on;
      teacherPanel?.setSharing(on);
    });

    function showTeacherPanel(lesson: TeacherLesson) {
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
      switch (msg.type) {
        case "state":
          objects.length = 0;
          objects.push(...Object.values(msg.state.objects));
          currentItemIndex = msg.state.activity?.itemIndex ?? 0;
          drag.setMyRole(msg.yourRole);
          overlay.setBackdrop(msg.state.backdrop);
          overlay.setObjects(objects);
          // The lost button is the student's; the ring is the teacher's. Neither sees the other's half.
          if (msg.yourRole === "student") overlay.showLostButton(() => client.send({ type: "lost" }));
          else overlay.setLostRing(msg.state.lost === true);
          console.log("[realia] joined room", code, "as", msg.yourRole);
          break;
        case "lesson":
          // Teacher only — the relay never sends this to the student.
          showTeacherPanel(msg.lesson);
          if (msg.lesson.link) void rememberLessonLink(msg.lesson.packId, msg.lesson.link);
          break;
        case "patch":
          drag.applyRemotePatch(msg.changed, msg.removed);
          if (msg.backdrop !== undefined) overlay.setBackdrop(msg.backdrop);
          if (msg.lost !== undefined) overlay.setLostRing(msg.lost); // only ever sent to the teacher
          break;
        case "peer":
          console.log("[realia] peer", msg.role, msg.connected ? "connected" : "disconnected");
          break;
        case "verdict":
          drag.onVerdict(msg.id, msg.zoneId, msg.correct, msg.feedback);
          break;
        case "revealProgress":
          overlay.setCardPeerProgress(msg.cardId, msg.stage);
          break;
        case "complete":
          // Arrives right after the patch that put the full stage in front of both people.
          overlay.playReveal();
          break;
      }
    }

    // The room code is in the address too: on Cloudflare it routes the socket to that room. The Node relay ignores the path.
    const client = connect({ url: `${relayWs()}/room/${encodeURIComponent(code)}`, code, packId: selectedPackId, onMessage: handle });

    cleanup = () => {
      stopShareWatch();
      client.destroy();
      teacherPanel?.destroy();
      cards.destroy();
      drag.destroy();
      overlay.destroy();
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
