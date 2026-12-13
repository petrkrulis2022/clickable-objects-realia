// The homework player: vennmeet.dev/x/<id>. It fetches the set from the relay, checks it with the same validator
// the relay used, and shows it as the lesson pages did: tabs, ticks that fill the gap, a word bank to drag from
// (mouse or finger), answers to say and type, sentences to translate. All text goes on the page with textContent.
import {
  isAccepted,
  SET_ID_RE,
  validateExerciseSet,
  wordBank,
  type ExerciseSet,
  type ExerciseTab,
  type GapItem,
  type GapTab,
  type TranslateTab,
} from "@vennmeet/exercises";

// ---------- where the set comes from ----------

/** The relay. On a local copy of the site (npm run dev:site), ?relay=http://localhost:<port> picks a local relay. */
function relayBase(): string {
  const local = location.hostname === "localhost" || location.hostname === "127.0.0.1";
  if (!local) return "https://relay.vennmeet.dev";
  const given = new URLSearchParams(location.search).get("relay");
  return given && /^http:\/\/(localhost|127\.0\.0\.1):\d{2,5}$/.test(given) ? given : "http://localhost:8787";
}

function setIdFromPath(): string | null {
  const m = location.pathname.match(/^\/x\/([^/]+)\/?$/);
  return m && SET_ID_RE.test(m[1]) ? m[1] : null;
}

// ---------- small DOM helpers (text only, never HTML) ----------

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function button(cls: string, text: string, onClick: () => void): HTMLButtonElement {
  const b = el("button", cls, text);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}

/** Restart a one-off animation class (the shake on a wrong answer). */
function flash(node: Element, cls = "shake"): void {
  node.classList.remove(cls);
  void (node as HTMLElement).offsetWidth;
  node.classList.add(cls);
  setTimeout(() => node.classList.remove(cls), 500);
}

const TAG_COLOURS = 4;
function tagNode(text: string, on = false): HTMLSpanElement {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  const t = el("span", `tag c${h % TAG_COLOURS}${on ? " on" : ""}`, text);
  return t;
}

// ---------- the page ----------

const SHORT: Record<ExerciseTab["kind"], string> = {
  choose: "Tick",
  "choose-drag": "Tick + drag",
  drag: "Drag",
  say: "Say",
  translate: "Translate",
};

function defaultInstructions(set: ExerciseSet, tab: ExerciseTab): string {
  switch (tab.kind) {
    case "choose":
      return "Read each sentence and tick the right answer. The words then fill in.";
    case "choose-drag":
      return "Tick the right answer. Then drag the right words into the gap.";
    case "drag":
      return "Drag the right words into each gap.";
    case "say":
      return "Say the missing words. Then type them and press Check, or press Show.";
    case "translate":
      return `Read the ${set.studentLanguage ? set.studentLanguage + " " : ""}sentence and say it in English. Then type it and press Check, or press Show.`;
  }
}

interface Progress {
  done: number;
  total: number;
  /** Called when an item is finished. */
  tick: () => void;
}

class Player {
  private current = 0;
  private pages: (HTMLElement | null)[];
  private complete: boolean[];

  constructor(private set: ExerciseSet) {
    this.pages = set.tabs.map(() => null);
    this.complete = set.tabs.map(() => false);
  }

  start(): void {
    const { set } = this;
    document.title = `${set.title} · Homework`;
    $("title").textContent = set.title;
    const sub = [set.level, set.topic].filter(Boolean).join(" · ");
    $("sub").textContent = sub;
    $("sub").hidden = !sub;
    if (set.rule) {
      const rule = $("rule");
      rule.textContent = set.rule;
      const ruleBtn = $<HTMLButtonElement>("ruleBtn");
      ruleBtn.hidden = false;
      ruleBtn.addEventListener("click", () => {
        rule.hidden = !rule.hidden;
        ruleBtn.setAttribute("aria-expanded", String(!rule.hidden));
      });
    }
    const reset = $<HTMLButtonElement>("resetBtn");
    reset.hidden = false;
    reset.addEventListener("click", () => this.restartTab());
    $("status").hidden = true;
    this.show(0);
  }

  private nav(): void {
    const nav = $("tabs");
    nav.replaceChildren(
      ...this.set.tabs.map((t, i) => {
        const b = el("button", this.complete[i] ? "complete" : "");
        b.type = "button";
        b.setAttribute("role", "tab");
        b.setAttribute("aria-selected", String(i === this.current));
        b.setAttribute("aria-controls", "pages");
        b.setAttribute("aria-label", `${i + 1}: ${t.title}${this.complete[i] ? " (done)" : ""}`);
        b.append(el("b", "", this.complete[i] ? "✓" : String(i + 1)), el("span", "", SHORT[t.kind]));
        b.addEventListener("click", () => this.show(i));
        return b;
      }),
    );
    (nav.children[this.current] as HTMLElement | undefined)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }

  show(i: number): void {
    this.current = i;
    this.pages[i] ??= this.build(i);
    $("pages").replaceChildren(this.pages[i]!);
    this.nav();
    window.scrollTo(0, 0);
  }

  private restartTab(): void {
    this.complete[this.current] = false;
    this.pages[this.current] = null;
    this.show(this.current);
  }

  private build(i: number): HTMLElement {
    const tab = this.set.tabs[i];
    const page = el("section", `page k-${tab.kind}`);
    page.append(el("h2", "", `${i + 1} · ${tab.title}`), el("p", "howto", tab.instructions ?? defaultInstructions(this.set, tab)));
    const count = el("p", "count");
    const doneLine = el("div", "finish");
    doneLine.setAttribute("role", "status");
    const progress: Progress = {
      done: 0,
      total: tab.items.length,
      tick: () => {
        progress.done++;
        count.textContent = `${progress.done} of ${progress.total} done`;
        if (progress.done === progress.total) this.finished(i, doneLine);
      },
    };
    count.textContent = `0 of ${progress.total} done`;
    page.append(count);
    if (tab.kind === "translate") translatePage(page, this.set, tab, progress);
    else gapPage(page, this.set, tab, i, progress);
    page.append(doneLine);
    return page;
  }

  private finished(i: number, line: HTMLElement): void {
    this.complete[i] = true;
    const all = this.complete.every(Boolean);
    line.replaceChildren(el("span", "", all ? "Every exercise done. Well done!" : "All done. Well done!"));
    const next = this.complete.findIndex((c, j) => !c && j > i);
    const target = next >= 0 ? next : this.complete.findIndex((c) => !c);
    if (target >= 0) {
      line.append(button("btn", `Next: ${target + 1} · ${this.set.tabs[target].title} →`, () => this.show(target)));
    }
    this.nav();
  }
}

// ---------- sentences with a gap ----------

const OPENS = /[(["“‘'\-–—/]$/;
const CLOSES = /^[.,!?;:…)\]"”’'\-–—/]/;

/** "before ___ (hint) after", with the gap node in the middle. */
function sentence(item: GapItem, n: number, gap: HTMLElement): HTMLDivElement {
  const s = el("div", "sent");
  s.append(el("span", "num", String(n)));
  if (item.before) s.append(document.createTextNode(item.before + (OPENS.test(item.before) ? "" : " ")));
  s.append(gap);
  if (item.hint) s.append(document.createTextNode(" "), el("span", "hint", `(${item.hint})`));
  if (item.after) s.append(document.createTextNode((CLOSES.test(item.after) && !item.hint ? "" : " ") + item.after));
  if (item.tag) s.append(tagNode(item.tag));
  return s;
}

function emptyGap(i: number): HTMLButtonElement {
  const g = el("button", "gap");
  g.type = "button";
  g.dataset.i = String(i);
  g.setAttribute("aria-label", `gap ${i + 1}`);
  g.append(el("span", "blank", "______"));
  return g;
}

/** Puts the answer in the gap: green when the student got it, blue when it was shown. */
function fill(gap: HTMLElement, text: string, how: "right" | "shown" = "right"): HTMLElement {
  const span = el("span", `gap ${how === "right" ? "filled" : "revealed"}`, text);
  gap.replaceWith(span);
  span.closest(".row")?.querySelector(".tag")?.classList.add("on");
  return span;
}

interface GapRow {
  item: GapItem;
  row: HTMLElement;
  gap: HTMLElement;
  ticked: boolean;
  filled: boolean;
  counted: boolean;
}

function gapPage(page: HTMLElement, set: ExerciseSet, tab: GapTab, tabIndex: number, progress: Progress): void {
  const choices = tab.kind === "choose" || tab.kind === "choose-drag" ? tab.choices : null;
  const twoSides = choices?.length === 2;
  if (twoSides) {
    const cols = el("div", "cols");
    cols.append(el("div", "", choices[0]), el("div"), el("div", "", choices[1]));
    page.append(cols);
  }
  const words = wordBank(set, tab, tabIndex);
  const bank = words.length ? el("div", tab.kind === "choose" ? "bank passive" : "bank") : null;
  const rows: GapRow[] = [];

  const finish = (r: GapRow) => {
    const done = (choices ? r.ticked : true) && r.filled;
    if (done && !r.counted) {
      r.counted = true;
      progress.tick();
    }
  };

  tab.items.forEach((item, i) => {
    const row = el("div", "row");
    let gap: HTMLElement;
    const r: GapRow = { item, row, gap: null as unknown as HTMLElement, ticked: false, filled: false, counted: false };
    if (tab.kind === "say") {
      const input = el("input", "gapin");
      input.type = "text";
      input.setAttribute("aria-label", `gap ${i + 1}`);
      input.autocomplete = "off";
      input.spellcheck = false;
      input.setAttribute("autocapitalize", "off");
      input.setAttribute("autocorrect", "off");
      input.setAttribute("enterkeyhint", "done");
      input.style.width = `${Math.min(Math.max(item.answer.length + 3, 7), 24)}ch`;
      gap = input;
    } else if (tab.kind === "choose") {
      // Filled by the tick, never by hand: not something to click.
      gap = el("span", "gap");
      gap.append(el("span", "blank", "______"));
    } else {
      gap = emptyGap(i);
    }
    r.gap = gap;
    row.append(sentence(item, i + 1, gap));

    if (choices) {
      row.classList.add("choose", `c${choices.length}`);
      choices.forEach((label, c) => {
        const b = el("button", `tick t${c}`);
        b.type = "button";
        b.setAttribute("aria-label", label);
        b.append(el("span", "mark"), el("span", "lbl", label));
        b.addEventListener("click", () => {
          if (r.ticked) return;
          if (c === item.choice) {
            r.ticked = true;
            b.classList.add("ok");
            (b.firstChild as HTMLElement).textContent = "✓";
            row.querySelectorAll<HTMLButtonElement>(".tick").forEach((x) => (x.disabled = true));
            if (tab.kind === "choose") {
              // The gap fills itself, and its word leaves the bank.
              const chip = bank && [...bank.querySelectorAll<HTMLElement>(".chip:not(.used)")].find((ch) => ch.textContent === item.answer);
              chip?.classList.add("used");
              setTimeout(() => {
                r.gap = fill(r.gap, item.answer);
                r.filled = true;
                finish(r);
              }, 250);
            } else {
              finish(r);
            }
          } else {
            b.classList.add("bad");
            (b.firstChild as HTMLElement).textContent = "✗";
            flash(b);
            setTimeout(() => {
              b.classList.remove("bad");
              (b.firstChild as HTMLElement).textContent = "";
            }, 900);
          }
        });
        row.append(b);
      });
      if (twoSides) row.classList.add("sides");
    }

    if (tab.kind === "say") {
      const input = gap as HTMLInputElement;
      const tools = el("div", "tools-row");
      const check = () => {
        if (r.filled) return;
        if (input.value.trim() && isAccepted(input.value, item)) {
          r.gap = fill(input, item.answer);
          r.filled = true;
          tools.remove();
          finish(r);
        } else {
          input.classList.add("bad");
          flash(input);
          input.focus();
        }
      };
      input.addEventListener("input", () => input.classList.remove("bad"));
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") check();
      });
      tools.append(
        button("small", "Check", check),
        button("small quiet", "Show", () => {
          r.gap = fill(input, item.answer, "shown");
          r.filled = true;
          tools.remove();
          finish(r);
        }),
      );
      row.append(tools);
    }
    rows.push(r);
    page.append(row);
  });

  if (bank) {
    bank.append(
      el("div", "label", tab.kind === "choose" ? "Words" : "Words · drag one to a gap, or tap a word, then a gap"),
    );
    const chips = el("div", "chips");
    for (const w of words) {
      const chip = el(tab.kind === "choose" ? "span" : "button", "chip", w);
      if (chip instanceof HTMLButtonElement) chip.type = "button";
      chips.append(chip);
    }
    bank.append(chips);
    page.append(bank);
    if (tab.kind !== "choose") {
      wireBank(page, bank, (chip, gapNode) => {
        const r = rows[Number(gapNode.dataset.i)];
        if (!r || r.filled) return false;
        if (isAccepted(chip.textContent ?? "", r.item)) {
          chip.classList.add("used");
          r.gap = fill(gapNode, r.item.answer);
          r.filled = true;
          finish(r);
          return true;
        }
        flash(r.row);
        return false;
      });
    }
  }
}

// ---------- the word bank: drag with a mouse or a finger, or tap a word and then a gap ----------

function wireBank(page: HTMLElement, bank: HTMLElement, place: (chip: HTMLElement, gap: HTMLElement) => boolean): void {
  let picked: HTMLElement | null = null;
  let press: { chip: HTMLElement; x: number; y: number; id: number } | null = null;
  let drag: { chip: HTMLElement; float: HTMLElement; over: HTMLElement | null; x: number; y: number; wasAbove: boolean } | null = null;
  let afterDrag = false;
  let raf = 0;

  const pick = (chip: HTMLElement | null) => {
    picked?.classList.remove("picked");
    picked = chip;
    picked?.classList.add("picked");
    page.classList.toggle("picking", !!picked);
  };

  const gapAt = (x: number, y: number): HTMLElement | null => {
    const t = document.elementFromPoint(x, y);
    const g = t instanceof Element ? (t.closest("button.gap") as HTMLElement | null) : null;
    return g && page.contains(g) ? g : null;
  };

  const highlight = () => {
    if (!drag) return;
    const g = gapAt(drag.x, drag.y);
    if (drag.over && drag.over !== g) drag.over.classList.remove("over");
    drag.over = g;
    g?.classList.add("over");
  };

  // Near the top (under the sticky header) or just above the bank, the page scrolls while a word is held.
  const autoscroll = () => {
    if (!drag) return;
    const headerBottom = document.querySelector("header")?.getBoundingClientRect().bottom ?? 0;
    const bankTop = bank.getBoundingClientRect().top;
    let dy = 0;
    if (drag.y < headerBottom + 56) dy = -Math.ceil((headerBottom + 56 - drag.y) / 6);
    else if (drag.y < bankTop && drag.y > bankTop - 56 && drag.wasAbove) dy = Math.ceil((drag.y - (bankTop - 56)) / 6);
    if (drag.y < bankTop - 56) drag.wasAbove = true;
    if (dy) {
      window.scrollBy(0, dy);
      highlight();
    }
    raf = requestAnimationFrame(autoscroll);
  };

  const begin = (chip: HTMLElement, x: number, y: number) => {
    pick(null);
    const float = chip.cloneNode(true) as HTMLElement;
    float.classList.add("lifted");
    float.removeAttribute("id");
    document.body.append(float);
    chip.classList.add("lifting");
    drag = { chip, float, over: null, x, y, wasAbove: false };
    move(x, y);
    raf = requestAnimationFrame(autoscroll);
  };

  const move = (x: number, y: number) => {
    if (!drag) return;
    drag.x = x;
    drag.y = y;
    drag.float.style.left = `${x}px`;
    drag.float.style.top = `${y}px`;
    highlight();
  };

  const end = (x: number | null, y: number | null) => {
    if (!drag) return;
    cancelAnimationFrame(raf);
    const { chip, float, over } = drag;
    over?.classList.remove("over");
    const g = x === null || y === null ? null : gapAt(x, y);
    drag = null;
    afterDrag = true; // the click that follows the release is not a tap
    if (g && place(chip, g)) {
      float.remove();
      chip.classList.remove("lifting");
      return;
    }
    // Back to its place in the bank.
    const r = chip.getBoundingClientRect();
    float.style.transition = "left .25s, top .25s";
    float.style.left = `${r.left + r.width / 2}px`;
    float.style.top = `${r.top + r.height / 2}px`;
    setTimeout(() => {
      float.remove();
      chip.classList.remove("lifting");
    }, 260);
  };

  // The word under the finger or mouse captures the pointer, so its moves and its release come back to the bank
  // wherever they happen on the page.
  bank.addEventListener("pointerdown", (e) => {
    afterDrag = false;
    const chip = (e.target as Element).closest?.(".chip") as HTMLElement | null;
    if (!chip || chip.classList.contains("used") || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.preventDefault();
    chip.setPointerCapture?.(e.pointerId);
    press = { chip, x: e.clientX, y: e.clientY, id: e.pointerId };
  });
  bank.addEventListener("pointermove", (e) => {
    if (drag) {
      e.preventDefault();
      move(e.clientX, e.clientY);
    } else if (press && e.pointerId === press.id && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 6) {
      begin(press.chip, e.clientX, e.clientY);
      press = null;
    }
  });
  bank.addEventListener("pointerup", (e) => {
    press = null;
    if (drag) end(e.clientX, e.clientY);
  });
  bank.addEventListener("pointercancel", () => {
    press = null;
    end(null, null);
  });

  // A tap or a click (or Enter on a word) picks the word; a tap on a gap then puts it there.
  bank.addEventListener("click", (e) => {
    if (afterDrag) {
      afterDrag = false;
      return;
    }
    const chip = (e.target as Element).closest?.(".chip") as HTMLElement | null;
    if (chip && !chip.classList.contains("used")) pick(picked === chip ? null : chip);
  });
  bank.addEventListener("keydown", () => (afterDrag = false));
  page.addEventListener("click", (e) => {
    const g = (e.target as Element).closest?.("button.gap") as HTMLElement | null;
    if (!g) return;
    if (!picked) {
      flash(bank, "nudge");
      return;
    }
    const chip = picked;
    pick(null);
    place(chip, g);
  });
}

// ---------- translate ----------

function translatePage(page: HTMLElement, set: ExerciseSet, tab: TranslateTab, progress: Progress): void {
  tab.items.forEach((item, i) => {
    const row = el("div", "row tr");
    const prompt = el("div", "prompt");
    prompt.append(el("span", "num", String(i + 1)));
    const said = el("span", "", item.prompt);
    if (set.studentLanguageCode) said.lang = set.studentLanguageCode;
    prompt.append(said);

    const answer = el("div", "en");
    answer.hidden = true;
    answer.lang = "en";
    answer.append(el("span", "", item.answer));
    if (item.tag) answer.append(tagNode(item.tag, true));
    if (item.accept?.length) answer.append(el("small", "", `Also right: ${item.accept.join(" · ")}`));

    const input = el("input", "trin");
    input.type = "text";
    input.lang = "en";
    input.placeholder = "Type it in English";
    input.setAttribute("aria-label", `sentence ${i + 1} in English`);
    input.autocomplete = "off";
    input.spellcheck = false;
    input.setAttribute("autocapitalize", "sentences");
    input.setAttribute("enterkeyhint", "done");
    const note = el("div", "note");
    note.setAttribute("aria-live", "polite");

    const tools = el("div", "tools-row");
    let finished = false;
    const done = (how: "right" | "shown") => {
      if (finished) return;
      finished = true;
      answer.hidden = false;
      answer.classList.add(how === "right" ? "right" : "shown");
      if (how === "right") answer.prepend(el("b", "ok", "✓ "));
      input.remove();
      tools.remove();
      note.remove();
      progress.tick();
    };
    const check = () => {
      if (input.value.trim() && isAccepted(input.value, item)) return done("right");
      input.classList.add("bad");
      flash(input);
      note.textContent = input.value.trim() ? "Not the same as our answer. Try again, or press Show to compare." : "Type your sentence first, or press Show.";
      input.focus();
    };
    input.addEventListener("input", () => input.classList.remove("bad"));
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") check();
    });
    tools.append(input, button("small", "Check", check), button("small quiet", "Show", () => done("shown")));
    row.append(prompt, tools, note, answer);
    page.append(row);
  });
}

// ---------- loading ----------

function problem(message: string, retry?: () => void): void {
  const status = $("status");
  status.hidden = false;
  status.classList.add("problem");
  status.replaceChildren(el("p", "", message));
  if (retry) status.append(button("btn", "Try again", retry));
}

/**
 * The teacher studio's preview (vennmeet.dev/studio): this page at /x/preview, inside the studio's own frame. The set
 * comes from the studio page by postMessage, from this site only, and passes the same validator as a published
 * set. Nothing is fetched or saved.
 */
function preview(): boolean {
  if (!/^\/x\/preview\/?$/.test(location.pathname) || window.parent === window) return false;
  let shown = false;
  window.addEventListener("message", (e) => {
    if (shown || e.origin !== location.origin || e.source !== window.parent) return;
    const data = e.data as { type?: string; set?: unknown } | null;
    if (data?.type !== "vennmeet-preview") return;
    shown = true;
    const checked = validateExerciseSet(data.set);
    if (!checked.ok) return problem(`This set can't be shown: ${checked.problems[0]}`);
    new Player(checked.set).start();
  });
  $("status").replaceChildren(el("p", "", "Loading the preview…"));
  window.parent.postMessage({ type: "vennmeet-preview-ready" }, location.origin);
  return true;
}

async function load(): Promise<void> {
  if (preview()) return;
  const id = setIdFromPath();
  if (!id) {
    problem("This homework link isn't complete. Check that you copied the whole link, or ask your teacher to send it again.");
    return;
  }
  const status = $("status");
  status.hidden = false;
  status.classList.remove("problem");
  status.replaceChildren(el("p", "", "Loading your homework…"));
  let res: Response;
  try {
    res = await fetch(`${relayBase()}/ex/${id}`, { headers: { accept: "application/json" } });
  } catch {
    problem("The homework couldn't load. Check your internet connection and try again.", () => void load());
    return;
  }
  if (res.status === 404) {
    problem("This homework isn't here any more: your teacher may have deleted it. Ask them for a new link.");
    return;
  }
  if (!res.ok) {
    problem("The homework couldn't load just now. Try again in a minute.", () => void load());
    return;
  }
  let checked;
  try {
    checked = validateExerciseSet(await res.json());
  } catch {
    checked = null;
  }
  if (!checked || !checked.ok) {
    problem("This homework can't be shown. Ask your teacher to check it and send the link again.");
    return;
  }
  new Player(checked.set).start();
}

void load();
