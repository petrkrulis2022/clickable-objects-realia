// Reads Meet's live captions, for live help (liveHelp.ts). Meet's DOM changes often and its labels are translated,
// so this leans on structure and on language-independent hooks, never on Meet's class names:
//   - the captions button is found by its icon (a .google-symbols ligature), and its state by aria-pressed;
//   - the caption area is a region (div[role="region"][tabindex="0"], with two fallbacks), found again every 2 s
//     because Meet re-renders it;
//   - in a speaker's block, the element holding the words has the speaker's name as its previous sibling.
// The parsing is pure (plain objects in, plain objects out) so it can be tested without a browser; the DOM part at
// the bottom only turns elements into those objects and watches for changes.

/** One element of the caption area, reduced to what the parser needs. */
export interface CaptionNode {
  /** Upper-case tag name, as Element.tagName. */
  tag: string;
  role: string | null;
  /** The element's own text nodes only (not its children's). */
  ownText: string;
  /** Everything inside it, as textContent. */
  text: string;
  /** data-is-self on this element: Meet's mark for your own captions. */
  selfMark: boolean;
  children: CaptionNode[];
  /** The element itself, so a block keeps its id while Meet rewrites its words. */
  ref: object;
}

export interface ParsedCaption {
  ref: object;
  speaker: string;
  self: boolean;
  text: string;
}

/** The icon ligatures of Meet's captions button, off and on (the words differ by language; the icon names don't). */
export const CAPTIONS_ICONS = ["closed_caption_off", "translate_cc", "closed_caption"];

export function isCaptionsIcon(text: string | null | undefined): boolean {
  return CAPTIONS_ICONS.includes((text ?? "").trim());
}

/** The first aria-pressed value among the captions buttons found ("true" / "false"), or null if none says. */
export function captionsPressedFrom(values: (string | null)[]): "true" | "false" | null {
  for (const v of values) if (v === "true" || v === "false") return v;
  return null;
}

/** On, off, or null when it can't be told (no button state, no caption words yet). */
export function captionsStatus(pressed: "true" | "false" | null, hasCaptionText: boolean): "on" | "off" | null {
  if (pressed === "true" || hasCaptionText) return "on";
  if (pressed === "false") return "off";
  return null;
}

/** Names Meet gives your own captions when the block has no data-is-self (English and Czech UI). */
const SELF_NAMES = ["you", "vy"];
const ICON_WORDS = new Set(["close", "settings", "language", "translate", "more_vert", "expand_more", "expand_less", "arrow_downward"]);
const ICON_TOKEN = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g;

/** UI text that turns up in the caption area: icon ligatures, "jump to bottom", someone joining or leaving. */
export function isNoiseLine(line: string): boolean {
  const t = line.replace(/\s+/g, " ").trim();
  if (!t) return true;
  if (/^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/.test(t) || ICON_WORDS.has(t)) return true;
  if (/^(jump|scroll|go) to (the )?(bottom|latest|end)$/i.test(t)) return true;
  if (/^(přejít|posunout)( se)? (na konec|dolů)$/i.test(t)) return true;
  const short = t.split(" ").length <= 6;
  if (short && /\b(has )?(joined|left)( the (call|meeting))?\.?$/i.test(t)) return true;
  if (short && /\b(se )?(připojil[ao]?|odešel|odešla|opustil[ao]?)( hovor| schůzku)?\.?$/i.test(t)) return true;
  return false;
}

function clean(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** The speaker's name without any icon ligature that sits in the same element (e.g. "more_vert"). */
export function cleanSpeaker(text: string): string {
  return clean(text.replace(ICON_TOKEN, " "));
}

function looksLikeName(s: string): boolean {
  return s.length > 0 && s.length <= 80 && s.split(" ").length <= 8 && !isNoiseLine(s);
}

export function isSelfName(speaker: string): boolean {
  return SELF_NAMES.includes(speaker.trim().toLowerCase());
}

function isControl(n: CaptionNode): boolean {
  return n.tag === "BUTTON" || n.role === "button" || n.role === "link" || n.role === "menuitem";
}

/** An element's words as a person reads them: its parts joined by spaces, without buttons or icon ligatures. */
function visibleText(n: CaptionNode): string {
  if (isControl(n)) return "";
  const parts = [clean(n.ownText), ...n.children.map(visibleText)].filter((t) => t && !isNoiseLine(t));
  return clean(parts.join(" "));
}

function hasSelfMark(n: CaptionNode): boolean {
  return n.selfMark || n.children.some(hasSelfMark);
}

function refsIn(n: CaptionNode, out = new Set<object>()): Set<object> {
  out.add(n.ref);
  for (const c of n.children) refsIn(c, out);
  return out;
}

/**
 * The speaker blocks in the caption area, in order. A block is an element whose child holding the words (it has
 * text of its own) comes right after the child holding the speaker's name. Buttons and UI text are skipped.
 */
export function parseCaptions(root: CaptionNode): ParsedCaption[] {
  const found: ParsedCaption[] = [];
  const byRef = new Map<object, ParsedCaption>();

  function walk(node: CaptionNode, parent: CaptionNode | null, inWords: boolean) {
    if (isControl(node)) return;
    let words = inWords;
    const own = clean(node.ownText);
    if (parent && !inWords && own && !isNoiseLine(own) && !byRef.has(parent.ref)) {
      const i = parent.children.indexOf(node);
      const nameNode = i > 0 ? parent.children[i - 1] : undefined;
      const speaker = nameNode && !isControl(nameNode) ? cleanSpeaker(visibleText(nameNode)) : "";
      const text = clean(node.text);
      if (nameNode && looksLikeName(speaker) && text && !isNoiseLine(text)) {
        // A name made of two parts ("Jana", "(Presenter)") looked like a block of its own: it wasn't.
        const inName = refsIn(nameNode);
        for (let k = found.length - 1; k >= 0; k--) {
          if (inName.has(found[k].ref)) {
            byRef.delete(found[k].ref);
            found.splice(k, 1);
          }
        }
        const block = { ref: parent.ref, speaker, self: hasSelfMark(parent) || isSelfName(speaker), text };
        found.push(block);
        byRef.set(parent.ref, block);
        words = true; // nothing inside the words is a block of its own
      }
    }
    for (const c of node.children) walk(c, node, words);
  }

  walk(root, null, false);
  return found;
}

/**
 * A stable id per caption block. The same element keeps its id while Meet corrects its words. When Meet re-renders
 * the area, a new element with the same speaker and the same (or a continued) text takes over the old id, so the
 * same question isn't seen twice.
 */
export class CaptionIds {
  private ids = new WeakMap<object, string>();
  private recent: { id: string; ref: object; speaker: string; text: string }[] = [];
  private next = 1;

  idFor(ref: object, speaker: string, text: string, isAlive: (ref: object) => boolean): string {
    const known = this.ids.get(ref);
    if (known) {
      const entry = this.recent.find((r) => r.id === known);
      if (entry) entry.text = text;
      return known;
    }
    for (let i = this.recent.length - 1; i >= 0; i--) {
      const r = this.recent[i];
      if (r.speaker !== speaker || isAlive(r.ref)) continue;
      if (text.startsWith(r.text) || r.text.startsWith(text)) {
        r.ref = ref;
        r.text = text;
        this.ids.set(ref, r.id);
        return r.id;
      }
    }
    const id = `c${this.next++}`;
    this.ids.set(ref, id);
    this.recent.push({ id, ref, speaker, text });
    if (this.recent.length > 30) this.recent.shift();
    return id;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The DOM part. Nothing here runs until startCaptionsReader() is called (live help started by the user).

const REGION_SELECTORS = [
  'div[role="region"][tabindex="0"]',
  '[role="region"][aria-label*="aption" i]',
  '[aria-live="polite"][aria-label*="aption" i]',
];

export function findCaptionRegion(doc: Document = document): Element | null {
  for (const sel of REGION_SELECTORS) {
    const el = doc.querySelector(sel);
    if (el && !el.closest("#vennmeet")) return el;
  }
  return null;
}

function captionsButtons(doc: Document): HTMLButtonElement[] {
  return Array.from(doc.querySelectorAll(".google-symbols"))
    .filter((icon) => isCaptionsIcon(icon.textContent))
    .map((icon) => icon.closest("button"))
    .filter((b): b is HTMLButtonElement => !!b);
}

export function captionsPressed(doc: Document = document): "true" | "false" | null {
  return captionsPressedFrom(captionsButtons(doc).map((b) => b.getAttribute("aria-pressed")));
}

function toTree(el: Element, depth = 0): CaptionNode {
  let own = "";
  for (const n of Array.from(el.childNodes)) if (n.nodeType === Node.TEXT_NODE) own += n.textContent ?? "";
  const self = el.getAttribute("data-is-self");
  return {
    tag: el.tagName,
    role: el.getAttribute("role"),
    ownText: own,
    text: el.textContent ?? "",
    selfMark: self === "" || self === "true",
    children: depth > 14 ? [] : Array.from(el.children).map((c) => toTree(c, depth + 1)),
    ref: el,
  };
}

export interface CaptionsReaderCallbacks {
  onBlock(id: string, speaker: string, self: boolean, text: string): void;
  onState(state: "on" | "off"): void;
}

export interface CaptionsReader {
  /** Tries to turn captions on (a few times, ~1.5 s apart). Resolves with whether they are on. */
  ensureOn(): Promise<boolean>;
  /** Reads the caption area right now, not on the next mutation. */
  scanNow(): void;
  stop(): void;
}

const RECHECK_MS = 2000;
const TURN_ON_ATTEMPTS = 4;
const TURN_ON_WAIT_MS = 1500;

export function startCaptionsReader(cb: CaptionsReaderCallbacks): CaptionsReader {
  const ids = new CaptionIds();
  let region: Element | null = null;
  let observer: MutationObserver | null = null;
  let scanTimer: ReturnType<typeof setTimeout> | undefined;
  let state: "on" | "off" | null = null;
  let stopped = false;

  function setState(s: "on" | "off") {
    if (s === state) return;
    state = s;
    cb.onState(s);
  }

  function read(): ParsedCaption[] {
    return region?.isConnected ? parseCaptions(toTree(region)) : [];
  }

  function scan() {
    scanTimer = undefined;
    if (stopped) return;
    const blocks = read();
    for (const b of blocks) cb.onBlock(ids.idFor(b.ref, b.speaker, b.text, (r) => (r as Element).isConnected), b.speaker, b.self, b.text);
    if (blocks.length) setState("on");
  }

  function schedule() {
    if (scanTimer === undefined) scanTimer = setTimeout(scan, 120);
  }

  function attach() {
    const r = findCaptionRegion();
    if (r === region) return;
    observer?.disconnect();
    observer = null;
    region = r;
    if (r) {
      observer = new MutationObserver(schedule);
      observer.observe(r, { childList: true, subtree: true, characterData: true, attributes: true });
      schedule();
    }
  }

  function check() {
    if (stopped) return;
    attach();
    const s = captionsStatus(captionsPressed(), read().length > 0);
    if (s) setState(s);
  }

  const monitor = setInterval(check, RECHECK_MS);
  check();

  async function ensureOn(): Promise<boolean> {
    for (let attempt = 0; attempt < TURN_ON_ATTEMPTS && !stopped; attempt++) {
      const pressed = captionsPressed();
      if (captionsStatus(pressed, read().length > 0) === "on") {
        setState("on");
        return true;
      }
      // Only when the button says "off": the click and the shortcut both toggle, so an unknown state is left alone.
      if (pressed === "false") {
        const btn = captionsButtons(document).find((b) => b.getAttribute("aria-pressed") === "false");
        if (attempt % 2 === 0 && btn) btn.click();
        else document.dispatchEvent(new KeyboardEvent("keydown", { key: "c", code: "KeyC", keyCode: 67, bubbles: true }));
      }
      await new Promise((r) => setTimeout(r, TURN_ON_WAIT_MS));
    }
    check();
    const on = captionsStatus(captionsPressed(), read().length > 0) === "on";
    setState(on ? "on" : "off");
    return on;
  }

  return {
    ensureOn,
    scanNow() {
      if (stopped) return;
      if (scanTimer !== undefined) clearTimeout(scanTimer);
      attach();
      if (scanTimer !== undefined) clearTimeout(scanTimer); // attach() may have scheduled one
      scan();
    },
    stop() {
      stopped = true;
      clearInterval(monitor);
      if (scanTimer !== undefined) clearTimeout(scanTimer);
      observer?.disconnect();
      observer = null;
      region = null;
    },
  };
}
