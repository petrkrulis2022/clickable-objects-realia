import type { Backdrop, Card, StageObject } from "@realia/shared";
import {
  BACKDROP_CROSSFADE_MS,
  CHIP_FONT_SIZE_PX,
  DROP_ZONE_BORDER,
  GAP_TEXT_FONT_SIZE_PX,
  SLIDE_HEADING_FONT_SIZE_PX,
  ZONE_BG,
  ZONE_LABEL_FONT_SIZE_PX,
  EMOJI_FONT_SIZE_PX,
  HELD_SCALE,
  HELD_SHADOW,
  OBJECT_BORDER,
  OBJECT_LABEL_COLOR,
  OBJECT_LABEL_FONT_SIZE_PX,
  OBJECT_LABEL_WEIGHT,
  OBJECT_MIN_SIZE_PX,
  OBJECT_RADIUS_PX,
  OBJECT_SHADOW,
  LOST_RING_COLOR,
  LOST_RING_GLOW,
  REVEAL_MS,
  SCRIM_COLOR,
  SCRIM_FEATHER_PX,
  SENTENCE_FONT_SIZE_PX,
  SENTENCE_GAP_PX,
  STAGE_ASPECT,
  SYSTEM_FONT_STACK,
  Z_INDEX_MAX,
  MEET_CONTROLS_PX,
} from "./design";
import { fillTextObject } from "./render";
import {
  computeStage,
  placeCustomStage,
  readCustomStage,
  sizeToPagePx,
  stageToPagePx,
  type CustomStage,
  type StageRect,
} from "./stage";

/** A size that follows the stage's content scale (--co-k): 1 unless she resized a hand-placed stage. */
const scaled = (px: number) => `calc(${px}px * var(--co-k, 1))`;

const CSS = `
  :host { all: initial; }
  .co-layer {
    position: fixed;
    inset: 0;
    z-index: ${Z_INDEX_MAX};
    pointer-events: none;
    font-family: ${SYSTEM_FONT_STACK};
  }
  .co-stage {
    position: absolute;
    overflow: visible;
    border-radius: 14px;
    /* The lost ring fades out slowly, so it never snaps off like an alarm. */
    transition: box-shadow 900ms ease-out;
  }
  /* Teacher only: the student tapped "?" — a soft amber ring round the stage. No sound, no text. */
  .co-stage.co-lost {
    box-shadow: 0 0 0 4px ${LOST_RING_COLOR}, 0 0 28px 8px ${LOST_RING_GLOW};
    transition: box-shadow 200ms ease-in;
  }
  /* Drag the bar to move the stage, the corner to resize it — like Venn's panel. Per device. */
  .co-stage-bar {
    position: absolute;
    left: 0;
    bottom: 100%;
    margin-bottom: 4px;
    height: 20px;
    padding: 0 10px;
    display: flex;
    align-items: center;
    border-radius: 6px;
    background: rgba(20, 20, 22, 0.85);
    color: #d0d0d0;
    font: 600 11px/1 ${SYSTEM_FONT_STACK};
    letter-spacing: 0.02em;
    white-space: nowrap;
    cursor: grab;
    pointer-events: auto;
    user-select: none;
    touch-action: none;
  }
  .co-stage-bar.co-moving { cursor: grabbing; }
  .co-stage-grip {
    position: absolute;
    right: -4px;
    bottom: -4px;
    width: 18px;
    height: 18px;
    cursor: nwse-resize;
    pointer-events: auto;
    touch-action: none;
    border-radius: 0 0 8px 0;
    background: linear-gradient(135deg, transparent 0 52%, rgba(255, 255, 255, 0.85) 52% 62%, transparent 62% 72%, rgba(255, 255, 255, 0.85) 72% 82%, transparent 82%);
  }
  /* Student only: the lost button. One circle, outside the stage, always the same. */
  .co-lost-btn {
    position: fixed;
    right: 20px;
    bottom: 104px;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    border: 2px solid #1a1a1a;
    background: #fff;
    color: #111;
    font: 700 22px/1 ${SYSTEM_FONT_STACK};
    box-shadow: ${OBJECT_SHADOW};
    cursor: pointer;
    pointer-events: auto;
    z-index: 3;
  }
  .co-scrim {
    position: absolute;
    inset: 0;
    background: ${SCRIM_COLOR};
    -webkit-mask-image:
      linear-gradient(to right, transparent 0, black ${SCRIM_FEATHER_PX}px, black calc(100% - ${SCRIM_FEATHER_PX}px), transparent 100%),
      linear-gradient(to bottom, transparent 0, black ${SCRIM_FEATHER_PX}px, black calc(100% - ${SCRIM_FEATHER_PX}px), transparent 100%);
    -webkit-mask-composite: source-in;
    mask-image:
      linear-gradient(to right, transparent 0, black ${SCRIM_FEATHER_PX}px, black calc(100% - ${SCRIM_FEATHER_PX}px), transparent 100%),
      linear-gradient(to bottom, transparent 0, black ${SCRIM_FEATHER_PX}px, black calc(100% - ${SCRIM_FEATHER_PX}px), transparent 100%);
    mask-composite: intersect;
    pointer-events: none;
  }
  .co-backdrop {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-position: center;
    opacity: 0;
    transition: opacity ${BACKDROP_CROSSFADE_MS}ms linear;
    pointer-events: none;
  }
  .co-backdrop.co-visible { opacity: var(--co-backdrop-dim, 1); }
  .co-objects { position: absolute; inset: 0; }
  .co-object {
    position: absolute;
    box-sizing: border-box;
    min-width: ${OBJECT_MIN_SIZE_PX}px;
    min-height: ${OBJECT_MIN_SIZE_PX}px;
    border-radius: ${OBJECT_RADIUS_PX}px;
    background: #fff;
    border: ${OBJECT_BORDER};
    box-shadow: ${OBJECT_SHADOW};
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    pointer-events: auto;
    user-select: none;
    touch-action: none;
    will-change: transform;
  }
  .co-object .co-emoji { font-size: ${scaled(EMOJI_FONT_SIZE_PX)}; line-height: 1; }
  .co-object .co-label {
    font-size: ${scaled(OBJECT_LABEL_FONT_SIZE_PX)};
    font-weight: ${OBJECT_LABEL_WEIGHT};
    color: ${OBJECT_LABEL_COLOR};
  }
  .co-object[data-kind="draggable"] { cursor: grab; }
  .co-object.co-held {
    cursor: grabbing;
    transform: scale(${HELD_SCALE});
    box-shadow: ${HELD_SHADOW};
    z-index: 9999;
  }
  .co-object[data-kind="zone"] {
    background: transparent;
    border: ${DROP_ZONE_BORDER};
    box-shadow: none;
    opacity: 0;
    pointer-events: none;
    transition: opacity 120ms linear;
  }
  .co-object[data-kind="zone"].co-zone-visible { opacity: 1; }
  .co-object[data-kind="card"] { cursor: pointer; gap: 4px; }
  .co-object[data-kind="card"] .co-card-audio-dot,
  .co-object[data-kind="card"] .co-card-emoji,
  .co-object[data-kind="card"] .co-card-translation {
    display: none;
  }
  .co-object[data-kind="card"].co-reveal-1 .co-card-audio-dot { display: inline-block; font-size: ${scaled(16)}; }
  .co-object[data-kind="card"].co-reveal-2 .co-card-emoji { display: inline-block; font-size: ${scaled(28)}; }
  .co-object[data-kind="card"].co-reveal-3 .co-card-translation {
    display: inline-block;
    font-size: ${scaled(13)};
    color: #555;
  }
  .co-card-dots {
    position: absolute;
    left: 0;
    right: 0;
    bottom: -14px;
    display: flex;
    justify-content: center;
    gap: 4px;
  }
  .co-card-dots .co-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.3);
  }
  .co-card-dots .co-dot.co-dot-filled { background: #fff; }
  /* --- Generalised kinds (sort, gap, match). Opaque on live video, never the 88px minimum. --- */
  .co-object[data-variant] { min-width: 0; min-height: 0; }
  .co-object[data-variant="chip"] {
    border-radius: 8px;
    padding: ${scaled(2)} ${scaled(6)};
    gap: 4px;
    flex-direction: row;
  }
  .co-object[data-variant="chip"] .co-label {
    font-size: ${scaled(CHIP_FONT_SIZE_PX)};
    line-height: 1.15;
    text-align: center;
    overflow: hidden;
    overflow-wrap: anywhere;
  }
  .co-object[data-variant="chip"] .co-emoji { font-size: ${scaled(18)}; }
  .co-object[data-kind="zone"][data-variant] {
    opacity: 1;
    background: ${ZONE_BG};
    border: ${DROP_ZONE_BORDER};
    justify-content: flex-start;
    align-items: stretch;
    padding: ${scaled(4)} ${scaled(8)};
  }
  .co-zone-label {
    color: #fff;
    font-size: ${scaled(ZONE_LABEL_FONT_SIZE_PX)};
    font-weight: 600;
    line-height: 1.2;
    overflow: hidden;
  }
  .co-object[data-variant="bin"] .co-zone-label { text-align: center; text-transform: uppercase; letter-spacing: 0.04em; }
  .co-object[data-variant="slot"] .co-zone-label { font-size: ${scaled(13)}; color: #ddd; }
  .co-object[data-kind="text"] {
    min-width: 0;
    min-height: 0;
    display: block;
    padding: ${scaled(8)} ${scaled(12)};
    pointer-events: none;
    font-size: ${scaled(GAP_TEXT_FONT_SIZE_PX)};
    line-height: 1.5;
    color: ${OBJECT_LABEL_COLOR};
    overflow: hidden;
  }
  .co-object[data-kind="text"].co-text-long { font-size: ${scaled(GAP_TEXT_FONT_SIZE_PX - 3)}; line-height: 1.4; }
  /* A slide: a heading, an optional subheading, then its lines. */
  .co-object[data-variant="heading"] { font-size: ${scaled(SLIDE_HEADING_FONT_SIZE_PX)}; font-weight: 700; line-height: 1.2; display: flex; align-items: center; }
  .co-object[data-variant="subheading"] { font-size: ${scaled(GAP_TEXT_FONT_SIZE_PX)}; font-style: italic; color: #333; display: flex; align-items: center; padding: 0 ${scaled(12)}; }
  .co-object[data-variant="line"] { font-size: ${scaled(GAP_TEXT_FONT_SIZE_PX - 1)}; line-height: 1.2; display: flex; align-items: center; justify-content: flex-start; text-align: left; padding: 0 ${scaled(12)}; }
  .co-object[data-variant="line"].co-text-long { font-size: ${scaled(GAP_TEXT_FONT_SIZE_PX - 4)}; line-height: 1.15; }
  .co-gap-mark {
    display: inline-block;
    min-width: 2.2em;
    margin: 0 2px;
    border-bottom: 2px solid #1a1a1a;
    text-align: center;
    font-size: 0.8em;
    font-weight: 700;
    color: #3a6ee8;
  }
  .co-card-silent {
    position: absolute;
    top: 3px;
    right: 5px;
    font-size: ${scaled(12)};
    opacity: 0.75;
  }
  .co-sentence {
    position: absolute;
    left: 0;
    right: 0;
    top: 100%;
    margin-top: ${scaled(SENTENCE_GAP_PX)};
    text-align: center;
    font-size: ${scaled(SENTENCE_FONT_SIZE_PX)};
    color: #fff;
    text-shadow: 0 1px 4px rgba(0,0,0,0.8);
    pointer-events: none;
  }
`;

/** Renders a gap exercise's text, drawing each "[n]" marker as a numbered blank. Text only — never HTML. */

export interface OverlayHandle {
  root: ShadowRoot;
  stageEl: HTMLDivElement;
  objectsEl: HTMLDivElement;
  getStage(): StageRect;
  setBackdrop(backdrop: Backdrop | null): void;
  setObjects(objects: StageObject[]): void;
  getObjectEl(id: string): HTMLElement | undefined;
  setZoneHighlight(zoneIds: ReadonlySet<string>): void;
  setSentence(text: string | null): void;
  setCardReveal(cardId: string, stage: 0 | 1 | 2 | 3): void;
  /** Teacher-only: how far the student has revealed this card. */
  setCardPeerProgress(cardId: string, stage: 0 | 1 | 2 | 3): void;
  /** The infogap reveal: every object on the stage, at once, over REVEAL_MS. */
  playReveal(): void;
  /** Reserves space on the left for the teacher panel so the stage never overlaps it. */
  setLeftInset(px: number): void;
  /** Teacher only: the soft amber ring while the student's lost flag is on. */
  setLostRing(on: boolean): void;
  /** Student only: the "?" button. Its look never changes, whatever happens after a tap. */
  showLostButton(onTap: () => void): void;
  onResize(cb: (stage: StageRect) => void): void;
  destroy(): void;
}

/**
 * Injects the single overlay root into document.body behind an open
 * shadow root, per docs/PRD.md: "Treat Meet as a background image."
 * This never queries or attaches to any Google Meet DOM element.
 */
export function mountOverlay(parent: HTMLElement = document.body): OverlayHandle {
  const host = document.createElement("div");
  host.id = "clickable-objects-root";
  const root = host.attachShadow({ mode: "open" });

  const style = document.createElement("style");
  style.textContent = CSS;
  root.appendChild(style);

  const layer = document.createElement("div");
  layer.className = "co-layer";
  root.appendChild(layer);

  const stageEl = document.createElement("div");
  stageEl.className = "co-stage";
  layer.appendChild(stageEl);

  const backdropA = document.createElement("div");
  const backdropB = document.createElement("div");
  backdropA.className = "co-backdrop";
  backdropB.className = "co-backdrop";
  stageEl.appendChild(backdropA);
  stageEl.appendChild(backdropB);
  const backdropEls: [HTMLDivElement, HTMLDivElement] = [backdropA, backdropB];
  let activeBackdrop = 0;
  let currentBackdropSrc: string | null = null;

  const scrim = document.createElement("div");
  scrim.className = "co-scrim";
  stageEl.appendChild(scrim);

  const objectsEl = document.createElement("div");
  objectsEl.className = "co-objects";
  stageEl.appendChild(objectsEl);

  const sentenceEl = document.createElement("div");
  sentenceEl.className = "co-sentence";
  stageEl.appendChild(sentenceEl);

  const bar = document.createElement("div");
  bar.className = "co-stage-bar";
  bar.textContent = "⠿  Realia — drag here to move · corner ◢ to resize";
  bar.title = "Drag to move · drag the bottom-right corner to resize · double-click to put it back";
  stageEl.appendChild(bar);

  const grip = document.createElement("div");
  grip.className = "co-stage-grip";
  grip.title = "Drag to resize";
  stageEl.appendChild(grip);

  parent.appendChild(host);

  let leftInsetPx = 0;
  // Where she put the stage by hand, if she did — null means the default
  // place (centred in the lower band). Remembered on this device only.
  let custom: CustomStage | null = null;
  let contentScale = 1;

  function placeStage(): StageRect {
    if (!custom) {
      contentScale = 1;
      return computeStage(window.innerWidth, window.innerHeight, leftInsetPx, MEET_CONTROLS_PX);
    }
    const p = placeCustomStage(custom, window.innerWidth, window.innerHeight);
    contentScale = p.k;
    return { x: p.x, y: p.y, w: p.w, h: p.h };
  }

  let stage = placeStage();
  const objectEls = new Map<string, HTMLElement>();
  let lastObjects: StageObject[] = [];
  const resizeCbs: Array<(s: StageRect) => void> = [];

  function layoutStage() {
    stageEl.style.left = `${stage.x}px`;
    stageEl.style.top = `${stage.y}px`;
    stageEl.style.width = `${stage.w}px`;
    stageEl.style.height = `${stage.h}px`;
    stageEl.style.setProperty("--co-k", String(contentScale));
  }

  function layoutObject(obj: StageObject, el: HTMLElement) {
    const { x, y } = stageToPagePx(stage, obj.pos);
    const minPx = obj.variant || obj.kind === "text" ? 0 : OBJECT_MIN_SIZE_PX * contentScale;
    const { w, h } = sizeToPagePx(stage, obj.size, minPx);
    // Object position is stage-relative; the stage element is itself
    // positioned in page coordinates, so children use stage-local px.
    const localX = x - stage.x;
    const localY = y - stage.y;
    el.style.left = `${localX}px`;
    el.style.top = `${localY}px`;
    el.style.width = `${w}px`;
    el.style.height = `${h}px`;
    el.style.zIndex = String(obj.z);
  }

  function buildObjectEl(obj: StageObject): HTMLElement {
    const el = document.createElement("div");
    el.className = "co-object";
    el.dataset.id = obj.id;
    el.dataset.kind = obj.kind;
    if (obj.variant) el.dataset.variant = obj.variant;

    if (obj.kind === "zone") {
      // The original place zones stay an empty dashed outline; bins and slots carry their label.
      if (obj.variant) {
        const label = document.createElement("span");
        label.className = "co-zone-label";
        label.textContent = obj.label;
        el.appendChild(label);
      }
      return el;
    }

    if (obj.kind === "text") {
      fillTextObject(document, el, obj);
      if (obj.label.length > (obj.variant === "line" ? 90 : 220)) el.classList.add("co-text-long");
      return el;
    }

    if (obj.kind === "card") {
      const card = obj as Card;
      const word = document.createElement("span");
      word.className = "co-card-word co-label";
      word.textContent = card.word;
      el.appendChild(word);

      const audioDot = document.createElement("span");
      audioDot.className = "co-card-audio-dot";
      audioDot.textContent = card.audio ? "🔊" : "🔇";
      el.appendChild(audioDot);

      // No recording exists for this word: say so, rather than voice it with a fallback.
      if (!card.audio) {
        const silent = document.createElement("span");
        silent.className = "co-card-silent";
        silent.textContent = "🔇";
        silent.title = "No recording for this word";
        el.appendChild(silent);
        el.dataset.silent = "true";
      }

      const emoji = document.createElement("span");
      emoji.className = "co-card-emoji";
      emoji.textContent = card.emoji ?? "";
      el.appendChild(emoji);

      const translation = document.createElement("span");
      translation.className = "co-card-translation";
      translation.textContent = card.translation;
      el.appendChild(translation);

      const dots = document.createElement("div");
      dots.className = "co-card-dots";
      for (let i = 0; i < 3; i++) {
        const dot = document.createElement("span");
        dot.className = "co-dot";
        dots.appendChild(dot);
      }
      el.appendChild(dots);

      return el;
    }

    if (obj.emoji) {
      const emoji = document.createElement("span");
      emoji.className = "co-emoji";
      emoji.textContent = obj.emoji;
      el.appendChild(emoji);
    }

    const label = document.createElement("span");
    label.className = "co-label";
    label.textContent = obj.label;
    el.appendChild(label);

    return el;
  }

  function setObjects(objects: StageObject[]) {
    const seen = new Set<string>();
    for (const obj of objects) {
      seen.add(obj.id);
      let el = objectEls.get(obj.id);
      if (el && (el.dataset.kind !== obj.kind || (el.dataset.variant ?? "") !== (obj.variant ?? "") || el.dataset.label !== obj.label)) {
        el.remove();
        objectEls.delete(obj.id);
        el = undefined;
      }
      if (!el) {
        el = buildObjectEl(obj);
        el.dataset.label = obj.label;
        objectEls.set(obj.id, el);
        objectsEl.appendChild(el);
      }
      layoutObject(obj, el);
    }
    for (const [id, el] of objectEls) {
      if (!seen.has(id)) {
        el.remove();
        objectEls.delete(id);
      }
    }
    lastObjects = objects;
  }

  function setBackdrop(backdrop: Backdrop | null) {
    const nextSrc = backdrop?.src ?? null;
    if (nextSrc === currentBackdropSrc) return;
    currentBackdropSrc = nextSrc;

    const incoming = backdropEls[1 - activeBackdrop];
    const outgoing = backdropEls[activeBackdrop];

    if (!backdrop) {
      outgoing.classList.remove("co-visible");
      incoming.classList.remove("co-visible");
      incoming.style.backgroundImage = "";
      return;
    }

    // backdrop.src is a pack-relative path (e.g. "backdrops/livingroom.jpg"),
    // shipped with the extension per docs/PRD.md, "A backdrop is a
    // picture, not an object... packaged with the pack, never a remote URL."
    incoming.style.backgroundImage = `url("${chrome.runtime.getURL(backdrop.src)}")`;
    incoming.style.backgroundSize = backdrop.fit === "contain" ? "contain" : "cover";
    incoming.style.backgroundPosition = "center";
    incoming.style.backgroundRepeat = "no-repeat";
    incoming.style.setProperty("--co-backdrop-dim", String(1 - (backdrop.dim ?? 0)));
    // Force layout so the opacity transition actually runs.
    void incoming.offsetWidth;
    incoming.classList.add("co-visible");
    outgoing.classList.remove("co-visible");
    activeBackdrop = 1 - activeBackdrop;
  }

  function recomputeStage() {
    stage = placeStage();
    layoutStage();
    for (const obj of lastObjects) {
      const el = objectEls.get(obj.id);
      if (el) layoutObject(obj, el);
    }
    for (const cb of resizeCbs) cb(stage);
  }

  function setLeftInset(px: number) {
    if (px === leftInsetPx) return;
    leftInsetPx = px;
    recomputeStage();
  }

  layoutStage();
  window.addEventListener("resize", recomputeStage);

  // --- Moving and resizing the stage by hand: the bar and the corner. ---
  const STAGE_PLACE_KEY = "realia.stagePlacement";
  /** A gesture starts from her last placement, or from the default place at its current size (scale 1). */
  const startPlacement = (): CustomStage => custom ?? { x: stage.x, y: stage.y, w: stage.w, refW: stage.w };

  function gesture(el: HTMLElement, next: (dx: number, dy: number, base: CustomStage) => CustomStage) {
    el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const base = startPlacement();
      const x0 = e.clientX;
      const y0 = e.clientY;
      const id = e.pointerId;
      try {
        el.setPointerCapture(id);
      } catch {
        /* a synthetic pointer: moves still arrive while over the element */
      }
      el.classList.add("co-moving");
      const move = (ev: PointerEvent) => {
        if (ev.pointerId !== id) return;
        custom = next(ev.clientX - x0, ev.clientY - y0, base);
        recomputeStage();
      };
      const end = (ev: PointerEvent) => {
        if (ev.pointerId !== id) return;
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerup", end);
        el.removeEventListener("pointercancel", end);
        el.classList.remove("co-moving");
        try {
          el.releasePointerCapture(id);
        } catch {
          /* already released */
        }
        if (!custom) return; // a click, not a drag
        // Keep what she actually sees: the placement after it was kept on screen.
        custom = { ...custom, x: stage.x, y: stage.y, w: stage.w };
        void chrome.storage.local.set({ [STAGE_PLACE_KEY]: custom });
      };
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", end);
      el.addEventListener("pointercancel", end);
    });
  }
  gesture(bar, (dx, dy, base) => ({ ...base, x: base.x + dx, y: base.y + dy }));
  // The stage keeps 16:9, so the corner follows whichever way she pulled further.
  gesture(grip, (dx, dy, base) => {
    const byHeight = dy * STAGE_ASPECT;
    return { ...base, w: base.w + (Math.abs(dx) >= Math.abs(byHeight) ? dx : byHeight) };
  });
  bar.addEventListener("dblclick", (e) => {
    e.stopPropagation();
    custom = null;
    recomputeStage();
    void chrome.storage.local.remove(STAGE_PLACE_KEY);
  });
  void chrome.storage.local
    .get(STAGE_PLACE_KEY)
    .then((r) => {
      const stored = readCustomStage(r?.[STAGE_PLACE_KEY]);
      if (stored && !custom) {
        custom = stored;
        recomputeStage();
      }
    })
    .catch(() => {
      /* no stored place: the default */
    });

  function setZoneHighlight(zoneIds: ReadonlySet<string>) {
    for (const [id, el] of objectEls) {
      if (el.dataset.kind !== "zone") continue;
      el.classList.toggle("co-zone-visible", zoneIds.has(id));
    }
  }

  function setSentence(text: string | null) {
    sentenceEl.textContent = text ?? "";
  }

  function setCardReveal(cardId: string, stage: 0 | 1 | 2 | 3) {
    const el = objectEls.get(cardId);
    if (!el) return;
    el.classList.toggle("co-reveal-1", stage >= 1);
    el.classList.toggle("co-reveal-2", stage >= 2);
    el.classList.toggle("co-reveal-3", stage >= 3);
  }

  function setCardPeerProgress(cardId: string, stage: 0 | 1 | 2 | 3) {
    const el = objectEls.get(cardId);
    if (!el) return;
    const dots = el.querySelectorAll(".co-card-dots .co-dot");
    dots.forEach((dot, i) => dot.classList.toggle("co-dot-filled", i < stage));
  }

  function playReveal() {
    for (const el of objectEls.values()) {
      el.animate(
        [
          { opacity: 0.35, transform: "scale(0.94)" },
          { opacity: 1, transform: "scale(1)" },
        ],
        { duration: REVEAL_MS, easing: "cubic-bezier(0.2, 0, 0, 1)" },
      );
    }
  }

  return {
    root,
    stageEl,
    objectsEl,
    getStage: () => stage,
    setBackdrop,
    setObjects,
    getObjectEl: (id) => objectEls.get(id),
    setZoneHighlight,
    setSentence,
    setCardReveal,
    setCardPeerProgress,
    playReveal,
    setLeftInset,
    setLostRing: (on) => stageEl.classList.toggle("co-lost", on),
    showLostButton: (onTap) => {
      if (root.querySelector(".co-lost-btn")) return;
      const b = document.createElement("button");
      b.className = "co-lost-btn";
      b.textContent = "?";
      b.title = "I'm lost";
      b.setAttribute("aria-label", "I'm lost");
      b.addEventListener("click", onTap);
      layer.appendChild(b);
    },
    onResize: (cb) => resizeCbs.push(cb),
    destroy: () => {
      window.removeEventListener("resize", recomputeStage);
      host.remove();
    },
  };
}
