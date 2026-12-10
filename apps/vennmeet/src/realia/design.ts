// Visual constants from docs/PRD.md, section "Visual design".
// Keep every magic number here so later steps (drag, zones, cards,
// teacher panel) read from one place instead of re-guessing values.

export const Z_INDEX_MAX = 2147483647;

export const STAGE_ASPECT = 16 / 9;
export const STAGE_BAND_FRACTION = 0.55; // lower 55% of the viewport
export const STAGE_MARGIN_PX = 24;
/** Meet's control bar along the bottom (mute, camera, share, leave): the stage's default place keeps clear of it. */
export const MEET_CONTROLS_PX = 88;

export const SCRIM_COLOR = "rgba(0,0,0,0.35)";
export const SCRIM_FEATHER_PX = 16;

export const BACKDROP_CROSSFADE_MS = 200;

export const OBJECT_MIN_SIZE_PX = 88;
export const OBJECT_RADIUS_PX = 12;
export const OBJECT_BORDER = "2px solid #1a1a1a";
export const OBJECT_SHADOW = "0 4px 12px rgba(0,0,0,0.45)";
export const OBJECT_LABEL_FONT_SIZE_PX = 18;
export const OBJECT_LABEL_WEIGHT = 600;
export const OBJECT_LABEL_COLOR = "#111";
export const SYSTEM_FONT_STACK =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
export const EMOJI_FONT_SIZE_PX = 40;

export const DROP_ZONE_BORDER = "2px dashed rgba(255,255,255,0.75)";
export const DROP_THRESHOLD_STAGE_WIDTH_FRACTION = 0.06;

export const SNAP_MS = 180;
export const SNAP_EASING = "cubic-bezier(0.2, 0, 0, 1)";
export const RETURN_MS = 280;
export const RETURN_SHAKE_PX = 6;
export const PULSE_MS = 160;
/** The infogap reveal: all objects, at once (docs/PRD.md, "13."). */
export const REVEAL_MS = 400;
export const HELD_SCALE = 1.05;
export const HELD_SHADOW = "0 10px 24px rgba(0,0,0,0.55)";

export const SENTENCE_FONT_SIZE_PX = 20;

// The generalised kinds (sort, gap, match): text-first, compact, and
// still opaque on their own ground over live video.
export const CHIP_FONT_SIZE_PX = 14;
export const ZONE_BG = "rgba(18,18,20,0.88)";
export const ZONE_LABEL_FONT_SIZE_PX = 14;
export const GAP_TEXT_FONT_SIZE_PX = 17;
export const SLIDE_HEADING_FONT_SIZE_PX = 26;
export const SENTENCE_GAP_PX = 8;

export const PEER_CURSOR_DOT_PX = 12;
export const PEER_CURSOR_LABEL_PX = 12;

export const TEACHER_PANEL_WIDTH_PX = 280;
export const TEACHER_PANEL_BG = "rgba(20,20,22,0.92)";
/** The plan strip's one signal: a stage running long. Amber, never red — it is information, not an alarm. */
export const PLAN_OVERRUN_COLOR = "#ffb84d";
/** The lost ring on the teacher's stage edge (prompt 15): soft amber, never red. */
export const LOST_RING_COLOR = "rgba(255,184,77,0.9)";
export const LOST_RING_GLOW = "rgba(255,184,77,0.45)";
