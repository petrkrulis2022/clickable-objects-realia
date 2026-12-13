import { attachDragHandle, type Pos } from "@overlay/shared";
import { LIVE_HELP as T } from "../copy";
import {
  CARD_TEXT_COLOR,
  CARD_TEXT_LINE_HEIGHT,
  CARD_TEXT_SIZE_PX,
  CARD_TITLE_COLOR,
  CARD_TITLE_FONT_SIZE_PX,
  CARD_TITLE_LETTER_SPACING,
  NARRATIVE_COLOR,
  NARRATIVE_WEIGHT,
  PANEL_BG,
  PANEL_RADIUS_PX,
  PANEL_SHADOW,
  SHARED_ACCENT_COLOR,
  SYSTEM_FONT_STACK,
  Z_INDEX_MAX,
} from "./design";
import type { LiveHelpView } from "./liveHelpState";

// The live help panel: its own panel, beside the private notes, in the same shadow root (the private layer's).
// Only the applicant sees it, like the rest of the private layer, and it goes away during a screen share the same
// way (setSharing, called from the one share watcher in content/index.ts).

const CSS = `
  .venn-lh-root {
    position: fixed;
    inset: 0;
    z-index: ${Z_INDEX_MAX};
    pointer-events: none;
    font-family: ${SYSTEM_FONT_STACK};
  }
  .venn-lh-root.venn-sharing { display: none; }
  .venn-lh-panel {
    position: absolute;
    top: 88px;
    right: 16px;
    box-sizing: border-box;
    width: 360px;
    max-width: calc(100vw - 24px);
    max-height: 70vh;
    background: ${PANEL_BG};
    border-radius: ${PANEL_RADIUS_PX}px;
    box-shadow: ${PANEL_SHADOW};
    pointer-events: auto;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    color: ${CARD_TEXT_COLOR};
  }
  .venn-lh-bar {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 8px 0 12px;
    flex-shrink: 0;
    background: rgba(255,255,255,0.07);
    border-bottom: 1px solid rgba(255,255,255,0.08);
    color: #b8b8b8;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.03em;
    cursor: grab;
    user-select: none;
    touch-action: none;
  }
  .venn-lh-bar span { flex: 1; }
  .venn-lh-btn {
    font: inherit;
    font-size: 11px;
    font-weight: 500;
    padding: 3px 9px;
    border-radius: 5px;
    border: none;
    background: rgba(255,255,255,0.1);
    color: #ddd;
    cursor: pointer;
  }
  .venn-lh-btn-primary { background: ${SHARED_ACCENT_COLOR}; color: #fff; }
  .venn-lh-body {
    overflow-y: auto;
    padding: 10px 12px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .venn-lh-chips { display: flex; flex-wrap: wrap; gap: 4px; }
  .venn-lh-chip {
    font-size: 11px;
    padding: 2px 8px;
    border-radius: 999px;
    background: rgba(217,164,65,0.16);
    color: #e2b35a;
  }
  .venn-lh-chip.venn-ok { background: rgba(111,207,143,0.14); color: #7fd79d; }
  .venn-lh-hint { font-size: 12px; line-height: 1.35; color: #e2b35a; }
  .venn-lh-label {
    font-size: ${CARD_TITLE_FONT_SIZE_PX}px;
    text-transform: uppercase;
    letter-spacing: ${CARD_TITLE_LETTER_SPACING};
    color: ${CARD_TITLE_COLOR};
    margin-bottom: 2px;
  }
  .venn-lh-question { font-size: 13px; line-height: 1.35; color: #cfcfcf; }
  .venn-lh-story { font-size: 14px; font-weight: 600; color: ${CARD_TEXT_COLOR}; }
  .venn-lh-cues { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; }
  .venn-lh-cues li {
    font-size: ${CARD_TEXT_SIZE_PX.M}px;
    line-height: ${CARD_TEXT_LINE_HEIGHT};
    color: ${NARRATIVE_COLOR};
    font-weight: ${NARRATIVE_WEIGHT};
  }
  .venn-lh-placeholder { font-size: 13px; color: #9a9a9a; }
  .venn-lh-error { font-size: 12px; color: #ff8a80; }
  .venn-lh-disclosure {
    background: rgba(255,255,255,0.05);
    border-left: 3px solid ${SHARED_ACCENT_COLOR};
    border-radius: 8px;
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 12px;
    line-height: 1.35;
  }
  .venn-lh-line { font-size: 13px; color: #fff; user-select: text; }
  .venn-lh-row { display: flex; flex-wrap: wrap; gap: 6px; }
`;

export interface LiveHelpPanelCallbacks {
  onPause(): void;
  onClose(): void;
  /** The applicant sent the line in the chat themselves. */
  onConfirmDisclosed(): void;
  /** Try posting the line again. */
  onRetryPost(): void;
  onMoved(pos: Pos): void;
}

export interface LiveHelpPanelHandle {
  render(view: LiveHelpView): void;
  setSharing(sharing: boolean): void;
  setPosition(pos: Pos): void;
  destroy(): void;
}

function div(cls: string, text = ""): HTMLDivElement {
  const d = document.createElement("div");
  d.className = cls;
  if (text) d.textContent = text;
  return d;
}

function btn(text: string, cls: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.className = cls;
  b.textContent = text;
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}

export function mountLiveHelpPanel(root: ShadowRoot, cb: LiveHelpPanelCallbacks): LiveHelpPanelHandle {
  const style = document.createElement("style");
  style.textContent = CSS;
  root.appendChild(style);

  const rootEl = div("venn-lh-root");
  const panel = div("venn-lh-panel");
  rootEl.appendChild(panel);

  const bar = div("venn-lh-bar");
  bar.title = T.dragHint;
  const title = document.createElement("span");
  title.textContent = T.panelTitle;
  const pauseBtn = btn(T.pause, "venn-lh-btn", () => cb.onPause());
  const closeBtn = btn(T.close, "venn-lh-btn", () => cb.onClose());
  // The buttons sit on the drag bar: a press on them must not start a drag.
  for (const b of [pauseBtn, closeBtn]) b.addEventListener("pointerdown", (e) => e.stopPropagation());
  bar.append(title, pauseBtn, closeBtn);

  const body = div("venn-lh-body");
  const chips = div("venn-lh-chips");
  const hints = div("");
  hints.style.display = "flex";
  hints.style.flexDirection = "column";
  hints.style.gap = "4px";

  const disclosure = div("venn-lh-disclosure");
  const intro = div("", T.manualIntro);
  const line = div("venn-lh-line");
  const copyBtn = btn(T.copy, "venn-lh-btn", async () => {
    try {
      await navigator.clipboard.writeText(line.textContent ?? "");
      copyBtn.textContent = T.copied;
    } catch {
      // Clipboard refused (no user activation, or the page's policy): select the line so Ctrl+C works.
      const range = document.createRange();
      range.selectNodeContents(line);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      copyBtn.textContent = T.copyFailed;
    }
    setTimeout(() => (copyBtn.textContent = T.copy), 2000);
  });
  const confirmBtn = btn(T.inChatNow, "venn-lh-btn venn-lh-btn-primary", () => cb.onConfirmDisclosed());
  const retryBtn = btn(T.tryAgain, "venn-lh-btn", () => cb.onRetryPost());
  const row = div("venn-lh-row");
  row.append(copyBtn, confirmBtn, retryBtn);
  disclosure.append(intro, line, row);

  const questionWrap = div("");
  const questionText = div("venn-lh-question");
  questionWrap.append(div("venn-lh-label", T.theyAsked), questionText);
  const story = div("venn-lh-story");
  const cues = document.createElement("ul");
  cues.className = "venn-lh-cues";
  const placeholder = div("venn-lh-placeholder");
  const error = div("venn-lh-error");

  body.append(chips, hints, disclosure, questionWrap, story, cues, placeholder, error);
  panel.append(bar, body);
  root.appendChild(rootEl);

  const drag = attachDragHandle(panel, bar, (pos) => cb.onMoved(pos));

  function show(el: HTMLElement, on: boolean) {
    el.style.display = on ? "" : "none";
  }

  function render(v: LiveHelpView) {
    chips.replaceChildren(
      ...v.status.map((s) => {
        const c = div(`venn-lh-chip${s.ok ? " venn-ok" : ""}`, s.text);
        return c;
      }),
    );
    hints.replaceChildren(...v.hints.map((h) => div("venn-lh-hint", h)));
    show(hints, v.hints.length > 0);

    show(disclosure, !!v.disclosure);
    if (v.disclosure && line.textContent !== v.disclosure.line) line.textContent = v.disclosure.line;

    show(questionWrap, !!v.question);
    questionText.textContent = v.question ?? "";
    show(story, !!v.story);
    story.textContent = v.story ?? "";
    show(cues, v.cues.length > 0);
    cues.replaceChildren(
      ...v.cues.map((c) => {
        const li = document.createElement("li");
        li.textContent = c;
        return li;
      }),
    );
    show(placeholder, !!v.placeholder);
    placeholder.textContent = v.placeholder ?? "";
    show(error, !!v.error);
    error.textContent = v.error ?? "";
    pauseBtn.textContent = v.pauseLabel;
  }

  return {
    render,
    setSharing: (sharing) => rootEl.classList.toggle("venn-sharing", sharing),
    setPosition: (pos) => {
      panel.style.left = `${pos.x}px`;
      panel.style.top = `${pos.y}px`;
      panel.style.right = "auto";
    },
    destroy: () => {
      drag.destroy();
      rootEl.remove();
      style.remove();
    },
  };
}
