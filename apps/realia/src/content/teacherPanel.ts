import type { TeacherLesson } from "@realia/shared";
import { attachDragHandle, type Pos } from "@overlay/shared";
import { PLAN_OVERRUN_COLOR, SYSTEM_FONT_STACK, TEACHER_PANEL_BG, TEACHER_PANEL_WIDTH_PX, Z_INDEX_MAX } from "./design";
import type { OverlayHandle } from "./overlay";
import { formatClock, formatPlanned, isOverrun, rowProgress } from "./planStrip";
import { NOTES_CSS, renderNotes } from "../shared/render";

const PANEL_WIDE_KEY = "realia.teacherPanelWide";
/** Notes are paragraphs to read aloud; 280px makes them a column of single words. The teacher can widen the panel. */
const WIDE_PANEL_PX = 460;

const PANEL_POS_KEY = "realia.teacherPanelPos";
/** The size she dragged the floating panel to by its corner, like Venn's panel. */
const PANEL_SIZE_KEY = "realia.teacherPanelSize";

const CSS = `${NOTES_CSS}
  .co-panel {
    position: fixed;
    left: 0;
    top: 0;
    bottom: 0;
    width: ${TEACHER_PANEL_WIDTH_PX}px;
    background: ${TEACHER_PANEL_BG};
    color: #f2f2f2;
    font-family: ${SYSTEM_FONT_STACK};
    z-index: ${Z_INDEX_MAX};
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    padding: 16px;
    gap: 12px;
    overflow: hidden;
    transition: transform 160ms ease-out;
  }
  .co-panel.co-collapsed { transform: translateX(calc(-100% + 14px)); }
  .co-panel.co-sharing { display: none; }
  .co-panel.co-floating {
    bottom: auto;
    height: auto;
    max-height: 90vh;
    border-radius: 12px;
    box-shadow: 0 8px 24px rgba(0,0,0,0.5);
    /* Floating, it resizes by its bottom-right corner, like Venn's panel. */
    resize: both;
    min-width: 240px;
    min-height: 160px;
    /* Made small, it scrolls: the answer key and the buttons keep their height, only the stage list gives way. */
    overflow-x: hidden;
    overflow-y: auto;
  }
  .co-panel.co-floating > * { flex-shrink: 0; }
  .co-panel.co-floating > .co-items { flex-shrink: 1; min-height: 60px; }
  .co-panel.co-floating::after {
    content: "";
    position: absolute;
    right: 3px;
    bottom: 3px;
    width: 12px;
    height: 12px;
    pointer-events: none;
    background: linear-gradient(135deg, transparent 0 55%, rgba(255,255,255,0.5) 55% 65%, transparent 65% 75%, rgba(255,255,255,0.5) 75% 85%, transparent 85%);
  }
  .co-panel-header { display: flex; align-items: center; gap: 8px; }
  .co-drag-handle {
    flex-shrink: 0;
    width: 20px;
    height: 20px;
    border-radius: 5px;
    border: none;
    background: rgba(255,255,255,0.08);
    color: #ccc;
    font-size: 12px;
    cursor: grab;
    touch-action: none;
  }
  .co-panel h2.co-drag-title { flex: 1; min-width: 0; cursor: grab; user-select: none; touch-action: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .co-panel h2 { margin: 0; font-size: 13px; font-weight: 600; color: #9a9a9a; text-transform: uppercase; letter-spacing: 0.04em; }
  .co-panel .co-prompt { font-size: 18px; font-weight: 600; line-height: 1.3; }
  .co-panel .co-source { font-size: 12px; color: #9a9a9a; text-transform: uppercase; letter-spacing: 0.04em; }
  .co-panel .co-key { margin: 0; padding: 8px 10px; border-radius: 8px; background: rgba(255,255,255,0.06); font-size: 13px; line-height: 1.4; color: #d8d8d8; list-style: none; max-height: 30vh; overflow-y: auto; }
  .co-panel .co-key:empty { display: none; }
  .co-panel .co-stage-notes { max-height: 46vh; overflow-y: auto; flex-shrink: 0; }
  .co-panel .co-stage-notes:empty { display: none; }
  .co-panel.co-wide { width: ${WIDE_PANEL_PX}px; }
  .co-panel .co-wide-btn { margin-left: auto; padding: 2px 8px; font-size: 12px; background: rgba(255,255,255,0.08); }
  .co-panel .co-nav { display: flex; gap: 8px; }
  .co-panel button {
    font: inherit;
    font-size: 14px;
    font-weight: 600;
    padding: 10px 14px;
    border-radius: 8px;
    border: none;
    cursor: pointer;
    background: #3a3a3d;
    color: #fff;
  }
  .co-panel button:disabled { opacity: 0.4; cursor: default; }
  .co-panel .co-nav button { flex: 1; }
  .co-panel .co-mark { display: flex; gap: 8px; }
  .co-panel .co-mark button.co-correct { background: #2f6f4f; }
  .co-panel .co-mark button.co-retry { background: #7a4a2a; }
  .co-panel .co-plan-clock { display: flex; justify-content: space-between; font-size: 13px; color: #9a9a9a; font-variant-numeric: tabular-nums; }
  .co-panel .co-plan-clock b { color: #e8e8e8; font-weight: 600; }
  .co-panel .co-items { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 2px; margin: 0; padding: 0; list-style: none; }
  .co-panel .co-items button.co-row {
    display: grid;
    grid-template-columns: 10px 1fr auto;
    align-items: baseline;
    gap: 8px;
    width: 100%;
    text-align: left;
    padding: 6px 8px;
    border-radius: 6px;
    font-size: 13px;
    font-weight: 400;
    color: #b8b8b8;
    background: transparent;
  }
  .co-panel .co-items button.co-row:hover { background: rgba(255,255,255,0.06); }
  .co-panel .co-items button.co-row.co-current { background: rgba(255,255,255,0.12); color: #fff; font-weight: 600; }
  .co-panel .co-row-dot { width: 8px; height: 8px; border-radius: 50%; border: 1.5px solid #8a8a8a; box-sizing: border-box; align-self: center; }
  .co-panel .co-row.co-done .co-row-dot { background: #8a8a8a; }
  .co-panel .co-row.co-current .co-row-dot { background: #fff; border-color: #fff; }
  .co-panel .co-row-time { font-size: 12px; color: #9a9a9a; font-variant-numeric: tabular-nums; }
  .co-panel .co-row-time.co-overrun { color: ${PLAN_OVERRUN_COLOR}; font-weight: 600; }
  .co-panel .co-collapse-btn {
    position: absolute;
    right: -14px;
    top: 16px;
    width: 14px;
    height: 40px;
    padding: 0;
    border-radius: 0 6px 6px 0;
    background: #3a3a3d;
    font-size: 11px;
  }
`;

function isEditable(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLElement && el.isContentEditable) return true;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/** True if the key went to something the user is typing into. */
function isTyping(e: Pick<KeyboardEvent, "composedPath">): boolean {
  const origin = e.composedPath()[0];
  if (origin instanceof Element && isEditable(origin)) return true;
  // activeElement can be a shadow host; follow it down to the real focus.
  let active: Element | null = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return isEditable(active);
}

export interface TeacherPanelOptions {
  overlay: OverlayHandle;
  /** The relay's teacher-only view of the pack: prompts and the answer key. The panel never sees the pack itself. */
  lesson: TeacherLesson;
  initialItemIndex: number;
  onSetActivity: (itemIndex: number) => void;
  onMark: (itemIndex: number, verdict: "correct" | "retry") => void;
}

export interface TeacherPanelController {
  destroy(): void;
  /** True while this browser shares its screen: the panel (the answer key) is not shown, and returns when sharing stops. */
  setSharing(on: boolean): void;
}

/**
 * The teacher-only panel and item navigation (docs/PRD.md, "7. Teacher
 * panel and activity runner"). Never rendered for the student — the
 * caller only constructs this for the teacher role. Docked left,
 * collapsible, reserves its own width from the stage via
 * overlay.setLeftInset so it truly never overlaps it.
 */
export function attachTeacherPanel(opts: TeacherPanelOptions): TeacherPanelController {
  const { overlay, lesson, onSetActivity, onMark } = opts;
  let currentIndex = opts.initialItemIndex;
  let collapsed = false;
  let floating = false;
  const startedAt = Date.now();
  let stageStartedAt = startedAt;
  const visited = new Set<number>();

  const style = document.createElement("style");
  style.textContent = CSS;
  overlay.root.appendChild(style);

  const panel = document.createElement("div");
  panel.className = "co-panel";
  overlay.root.appendChild(panel);

  const headerRow = document.createElement("div");
  headerRow.className = "co-panel-header";
  panel.appendChild(headerRow);

  const dragHandle = document.createElement("button");
  dragHandle.className = "co-drag-handle";
  dragHandle.textContent = "⠿";
  dragHandle.title = "Drag to move";
  headerRow.appendChild(dragHandle);

  const header = document.createElement("h2");
  header.className = "co-drag-title";
  header.textContent = lesson.title;
  header.title = "Drag to move";
  headerRow.appendChild(header);

  const wideBtn = document.createElement("button");
  wideBtn.className = "co-wide-btn";
  wideBtn.title = "Wider or narrower panel";
  headerRow.appendChild(wideBtn);

  // The plan strip's header: elapsed lesson time, and the current stage's plan.
  const clockEl = document.createElement("div");
  clockEl.className = "co-plan-clock";
  const lessonClock = document.createElement("span");
  const stageClock = document.createElement("span");
  clockEl.append(lessonClock, stageClock);
  panel.appendChild(clockEl);

  const sourceEl = document.createElement("div");
  sourceEl.className = "co-source";
  panel.appendChild(sourceEl);

  const promptEl = document.createElement("div");
  promptEl.className = "co-prompt";
  panel.appendChild(promptEl);

  // Teacher-only: the current activity's answers, so the key is in front of her, not in another tab.
  const keyEl = document.createElement("ul");
  keyEl.className = "co-key";
  panel.appendChild(keyEl);

  // Teacher-only: this stage's notes — what to say (blue) and the answers (amber). They move with the stage.
  const notesEl = document.createElement("div");
  notesEl.className = "co-stage-notes";
  panel.appendChild(notesEl);


  const nav = document.createElement("div");
  nav.className = "co-nav";
  const prevBtn = document.createElement("button");
  prevBtn.textContent = "← Previous";
  const nextBtn = document.createElement("button");
  nextBtn.textContent = "Next (n) →";
  nav.append(prevBtn, nextBtn);
  panel.appendChild(nav);

  const mark = document.createElement("div");
  mark.className = "co-mark";
  const correctBtn = document.createElement("button");
  correctBtn.className = "co-correct";
  correctBtn.textContent = "Correct (1)";
  const retryBtn = document.createElement("button");
  retryBtn.className = "co-retry";
  retryBtn.textContent = "Retry (2)";
  mark.append(correctBtn, retryBtn);
  panel.appendChild(mark);

  // The plan strip: one row per stage. A tap goes through goTo, the same path as `n`.
  const list = document.createElement("ol");
  list.className = "co-items";
  const rows = lesson.items.map((item, i) => {
    const li = document.createElement("li");
    const row = document.createElement("button");
    row.className = "co-row";
    const dot = document.createElement("span");
    dot.className = "co-row-dot";
    const label = document.createElement("span");
    const text = item.prompt.length > 90 ? `${item.prompt.slice(0, 87)}…` : item.prompt;
    label.textContent = `${i + 1}. ${item.source ? `${item.source} · ` : ""}${text}`;
    const time = document.createElement("span");
    time.className = "co-row-time";
    time.textContent = formatPlanned(item.minutes);
    row.append(dot, label, time);
    row.addEventListener("click", () => goTo(i));
    li.appendChild(row);
    list.appendChild(li);
    return { row, time };
  });
  panel.appendChild(list);

  const collapseBtn = document.createElement("button");
  collapseBtn.className = "co-collapse-btn";
  collapseBtn.textContent = "‖";
  panel.appendChild(collapseBtn);

  let wide = false;
  const panelWidth = () => (wide ? WIDE_PANEL_PX : TEACHER_PANEL_WIDTH_PX);

  function setCollapsed(next: boolean) {
    collapsed = next;
    panel.classList.toggle("co-collapsed", collapsed);
    overlay.setLeftInset(collapsed || floating ? 0 : panelWidth());
  }

  function setWide(next: boolean) {
    wide = next;
    panel.classList.toggle("co-wide", wide);
    wideBtn.textContent = wide ? "⇤ narrow" : "⇥ wide";
    setCollapsed(collapsed);
  }
  wideBtn.addEventListener("click", () => {
    // A corner-resized width would override the toggle: let the toggle win.
    panel.style.width = "";
    void chrome.storage.local.remove(PANEL_SIZE_KEY);
    setWide(!wide);
    void chrome.storage.local.set({ [PANEL_WIDE_KEY]: wide });
  });

  /**
   * "Dragged anywhere on screen" (on request, not in docs/PRD.md) —
   * once the panel leaves its left-edge dock, the stage should
   * reclaim that reserved width rather than leaving a permanent gap
   * nothing occupies. Idempotent: called from the drag-position apply
   * function, which fires on every pointermove, not just once.
   */
  function makeFloating() {
    if (floating) return;
    floating = true;
    panel.classList.add("co-floating");
    overlay.setLeftInset(0);
  }

  function applyFloatingPosition(el: HTMLElement, pos: Pos) {
    makeFloating();
    el.style.left = `${pos.x}px`;
    el.style.top = `${pos.y}px`;
    el.style.right = "auto";
    el.style.bottom = "auto";
    // Deliberately not touching transform — co-collapsed's slide
    // animation depends on it, unlike VennMeet/ScreenView's panels.
  }

  const dragCtl = attachDragHandle(
    panel,
    dragHandle,
    (pos) => void chrome.storage.local.set({ [PANEL_POS_KEY]: pos }),
    applyFloatingPosition,
  );
  // The title is a handle too: a bigger target than the ⠿ button.
  const titleDragCtl = attachDragHandle(
    panel,
    header,
    (pos) => void chrome.storage.local.set({ [PANEL_POS_KEY]: pos }),
    applyFloatingPosition,
  );
  void chrome.storage.local.get([PANEL_POS_KEY, PANEL_SIZE_KEY]).then((result) => {
    const stored = result[PANEL_POS_KEY] as Pos | undefined;
    if (stored) applyFloatingPosition(panel, stored);
    const size = result[PANEL_SIZE_KEY] as { w: number; h: number } | undefined;
    if (stored && size && size.w > 0 && size.h > 0) {
      panel.style.width = `${size.w}px`;
      panel.style.height = `${size.h}px`;
    }
  });
  // Resizing by the corner sets an inline width/height (nothing else does), so only then is there a size to keep.
  let sizeTimer: number | undefined;
  const sizeObserver = new ResizeObserver(() => {
    if (!floating || !panel.style.width) return;
    clearTimeout(sizeTimer);
    sizeTimer = window.setTimeout(() => {
      void chrome.storage.local.set({ [PANEL_SIZE_KEY]: { w: panel.offsetWidth, h: panel.offsetHeight } });
    }, 300);
  });
  sizeObserver.observe(panel);

  function render() {
    const item = lesson.items[currentIndex];
    promptEl.textContent = item ? `${currentIndex + 1}/${lesson.items.length}: ${item.prompt}` : "";
    sourceEl.textContent = item && item.kind !== "place" ? `${item.kind}${item.source ? ` · ${item.source}` : ""}` : "";
    const keyLines = item && item.kind !== "place" ? [...item.key, ...(item.wrong.length ? [`wrong: ${item.wrong.join(", ")}`] : [])] : [];
    keyEl.replaceChildren(...keyLines.map((text) => Object.assign(document.createElement("li"), { textContent: text })));
    notesEl.replaceChildren(...(item?.notes?.length ? [renderNotes(document, item.notes)] : []));
    notesEl.scrollTop = 0;
    prevBtn.disabled = currentIndex <= 0;
    nextBtn.disabled = currentIndex >= lesson.items.length - 1;
    rows.forEach(({ row }, i) => {
      const progress = rowProgress(i, currentIndex, visited);
      row.classList.toggle("co-current", progress === "current");
      row.classList.toggle("co-done", progress === "done");
    });
    rows[currentIndex]?.row.scrollIntoView({ block: "nearest" });
    tick();
  }

  /** Once a second: the clocks, and the current row's time turning amber if the stage runs long. */
  function tick() {
    const now = Date.now();
    const minutes = lesson.items[currentIndex]?.minutes;
    lessonClock.replaceChildren("Lesson ", Object.assign(document.createElement("b"), { textContent: formatClock(now - startedAt) }));
    stageClock.textContent = minutes === undefined ? `stage ${formatClock(now - stageStartedAt)}` : `stage ${formatClock(now - stageStartedAt)} / ${formatPlanned(minutes)}`;
    rows.forEach(({ time }, i) => time.classList.toggle("co-overrun", i === currentIndex && isOverrun(now - stageStartedAt, minutes)));
  }

  function goTo(index: number) {
    if (index < 0 || index >= lesson.items.length || index === currentIndex) return;
    visited.add(currentIndex);
    currentIndex = index;
    stageStartedAt = Date.now();
    onSetActivity(currentIndex);
    render();
  }

  function next() {
    goTo(currentIndex + 1);
  }
  function prev() {
    goTo(currentIndex - 1);
  }
  function markCurrent(verdict: "correct" | "retry") {
    onMark(currentIndex, verdict);
  }

  nextBtn.addEventListener("click", next);
  prevBtn.addEventListener("click", prev);
  correctBtn.addEventListener("click", () => markCurrent("correct"));
  retryBtn.addEventListener("click", () => markCurrent("retry"));
  collapseBtn.addEventListener("click", () => setCollapsed(!collapsed));

  // Global, not focus-scoped ("Keys must work without the panel being
  // focused") — and deliberately never touches space, which Meet uses
  // as push-to-talk while muted, so that keeps working normally no
  // matter where the pointer is.
  function onKeydown(e: KeyboardEvent) {
    if (e.key === " ") return;
    // Never steal keys while someone is typing — Meet's chat, a caption
    // box, anything editable. This reads only generic browser state
    // (the focused element's tag and isContentEditable), never Meet's
    // own markup, so it fits the no-host-DOM rule and works unchanged
    // on any call platform. Modified keys (Ctrl+1 switches tabs) are
    // left alone too.
    if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e)) return;
    switch (e.key) {
      case "n":
        next();
        break;
      case "1":
        markCurrent("correct");
        break;
      case "2":
        markCurrent("retry");
        break;
      case "\\":
        setCollapsed(!collapsed);
        break;
      default:
        return;
    }
  }
  window.addEventListener("keydown", onKeydown);

  const timerId = window.setInterval(tick, 1000);

  setWide(false);
  void chrome.storage.local.get(PANEL_WIDE_KEY).then((r) => {
    if (r[PANEL_WIDE_KEY] === true) setWide(true);
  });
  setCollapsed(false);
  render();

  return {
    setSharing: (on) => panel.classList.toggle("co-sharing", on),
    destroy: () => {
      window.removeEventListener("keydown", onKeydown);
      dragCtl.destroy();
      titleDragCtl.destroy();
      sizeObserver.disconnect();
      clearTimeout(sizeTimer);
      clearInterval(timerId);
      overlay.setLeftInset(0);
      panel.remove();
      style.remove();
    },
  };
}
