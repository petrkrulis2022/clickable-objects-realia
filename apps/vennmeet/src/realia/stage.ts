import { STAGE_ASPECT, STAGE_BAND_FRACTION, STAGE_MARGIN_PX } from "./design";
import type { Vec } from "@realia/shared";

export interface StageRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The stage is defined against a fixed 16:9 aspect, letterboxed and
 * centred inside the lower band of the viewport — never against the
 * raw viewport — so two people with different window shapes still
 * see the same relative arrangement. See docs/PRD.md, "The stage,
 * not the viewport."
 *
 * `leftInsetPx` reserves space on the left for the teacher panel
 * (docs/PRD.md, "7. Teacher panel and activity runner": "never
 * overlapping the stage"). On a very wide window the stage can
 * otherwise reach the viewport's left edge, so this is computed into
 * the geometry itself rather than hoping typical window shapes avoid
 * the overlap.
 */
export function computeStage(viewportW: number, viewportH: number, leftInsetPx = 0, bottomInsetPx = 0): StageRect {
  // `bottomInsetPx` keeps the call's own controls (Meet's bar: mute, camera, leave) clear of the stage.
  const usableH = Math.max(0, viewportH - bottomInsetPx);
  const bandTop = usableH * (1 - STAGE_BAND_FRACTION);
  const bandHeight = usableH * STAGE_BAND_FRACTION;

  const regionW = Math.max(0, viewportW - leftInsetPx);
  const availableW = Math.max(0, regionW - 2 * STAGE_MARGIN_PX);
  const availableH = Math.max(0, bandHeight - 2 * STAGE_MARGIN_PX);

  let w: number;
  let h: number;
  if (availableW / availableH > STAGE_ASPECT) {
    h = availableH;
    w = h * STAGE_ASPECT;
  } else {
    w = availableW;
    h = w / STAGE_ASPECT;
  }

  const x = leftInsetPx + (regionW - w) / 2;
  const y = bandTop + (bandHeight - h) / 2;

  return { x, y, w, h };
}

/**
 * A stage the user placed by hand (dragged by its bar, resized by its
 * corner): top-left corner and width in viewport px — the height always
 * follows STAGE_ASPECT. `refW` is the stage's width when she first moved
 * it, so the content scales by w / refW and looks unchanged until she
 * resizes. Per device: the other side's stage is not affected, because
 * every position on the stage is relative (0..1).
 */
export interface CustomStage {
  x: number;
  y: number;
  w: number;
  refW: number;
}

/** Smallest stage width she can shrink it to — below this the chips stop being readable. */
export const MIN_STAGE_W_PX = 360;
/** Nor below this share of its first size: the text shrinks with the stage, and must stay readable on any screen. */
export const MIN_CONTENT_SCALE = 0.6;
/** Room kept above the stage for its drag bar, so the bar can't be pushed off the top. */
export const STAGE_BAR_SPACE_PX = 28;
const EDGE_PX = 4;

/** Where a hand-placed stage actually goes in this viewport — kept whole and on screen — and its content scale. */
export function placeCustomStage(c: CustomStage, viewportW: number, viewportH: number): StageRect & { k: number } {
  const maxW = Math.max(0, Math.min(viewportW - 2 * EDGE_PX, (viewportH - STAGE_BAR_SPACE_PX - EDGE_PX) * STAGE_ASPECT));
  const minW = Math.max(MIN_STAGE_W_PX, MIN_CONTENT_SCALE * c.refW);
  const w = Math.max(Math.min(c.w, maxW), Math.min(minW, maxW));
  const h = w / STAGE_ASPECT;
  const x = Math.min(Math.max(c.x, EDGE_PX), Math.max(EDGE_PX, viewportW - EDGE_PX - w));
  const y = Math.min(Math.max(c.y, STAGE_BAR_SPACE_PX), Math.max(STAGE_BAR_SPACE_PX, viewportH - EDGE_PX - h));
  const k = c.refW > 0 ? w / c.refW : 1;
  return { x, y, w, h, k };
}

/** A stored placement, if it is one; anything else (old or damaged storage) is ignored. */
export function readCustomStage(v: unknown): CustomStage | null {
  if (!v || typeof v !== "object") return null;
  const c = v as Record<string, unknown>;
  const ok = ["x", "y", "w", "refW"].every((key) => typeof c[key] === "number" && Number.isFinite(c[key]));
  return ok && (c.w as number) > 0 && (c.refW as number) > 0 ? { x: c.x as number, y: c.y as number, w: c.w as number, refW: c.refW as number } : null;
}

/** Normalised 0..1 stage coordinate -> absolute page pixels. */
export function stageToPagePx(stage: StageRect, pos: Vec): { x: number; y: number } {
  return { x: stage.x + pos.x * stage.w, y: stage.y + pos.y * stage.h };
}

/** Normalised 0..1 stage-relative size -> pixel size, floored to a minimum. */
export function sizeToPagePx(
  stage: StageRect,
  size: { w: number; h: number },
  minPx: number,
): { w: number; h: number } {
  return {
    w: Math.max(minPx, size.w * stage.w),
    h: Math.max(minPx, size.h * stage.h),
  };
}

/** Clamp a normalised position so the object (by its normalised size) never leaves the stage. */
export function clampPos(pos: Vec, size: { w: number; h: number }): Vec {
  return {
    x: Math.min(Math.max(pos.x, 0), Math.max(0, 1 - size.w)),
    y: Math.min(Math.max(pos.y, 0), Math.max(0, 1 - size.h)),
  };
}
