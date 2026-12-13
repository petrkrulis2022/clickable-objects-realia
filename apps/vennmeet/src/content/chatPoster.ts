// Posts one line in the Meet chat: the disclosure line live help needs before it may help in a real interview
// (liveHelp.ts, DISCLOSURE_LINE). When it can't be sure the line went out, it says so, and the panel falls back to
// "copy it, send it yourself, then press It's in the chat now".
//
// Language-independent hooks first: the chat button's data-panel-id, the send button's icon ligature, structure.
// Never Meet's reCAPTCHA textarea (g-recaptcha-response), which is the only textarea on the page while chat is closed.
// The decisions are pure functions so they can be tested without a browser.

export interface TextareaInfo {
  id: string;
  name: string;
  className: string;
  ariaLabel: string;
  visible: boolean;
  /** Inside the panel the chat button controls (aria-controls), when Meet says which one that is. */
  inChatPanel: boolean;
  /** Inside VennMeet's own UI. */
  ours: boolean;
}

function isRecaptcha(t: TextareaInfo): boolean {
  return /recaptcha/i.test(`${t.id} ${t.name} ${t.className}`);
}

/** Which textarea is the chat's message box: its index, or -1 when none is, or when it can't be told apart. */
export function pickChatBox(candidates: TextareaInfo[]): number {
  const usable = candidates.map((t, i) => ({ t, i })).filter(({ t }) => t.visible && !t.ours && !isRecaptcha(t));
  const inPanel = usable.filter(({ t }) => t.inChatPanel);
  if (inPanel.length === 1) return inPanel[0].i;
  const labelled = usable.filter(({ t }) => /^send a message/i.test(t.ariaLabel.trim()));
  if (labelled.length === 1) return labelled[0].i;
  if (usable.length === 1) return usable[0].i;
  return -1;
}

export type BoxDecision = "fill" | "disabled" | "draft";

/** Fill the box only when it's open and empty: never overwrite what the applicant was typing. */
export function chatBoxDecision(box: { disabled: boolean; value: string }): BoxDecision {
  if (box.disabled) return "disabled";
  if (box.value.trim()) return "draft";
  return "fill";
}

export function isSendIcon(text: string | null | undefined): boolean {
  return (text ?? "").trim() === "send";
}

function norm(s: string): string {
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

/** The line went out: it shows in the message list, or the box we filled is empty again after Send. */
export function postedConfirmed(boxValue: string, line: string, listText: string): boolean {
  return norm(listText).includes(norm(line)) || boxValue.trim() === "";
}

export type PostFailure = "no-chat" | "no-box" | "disabled" | "draft" | "no-send" | "not-confirmed";
export type PostResult = { ok: true } | { ok: false; reason: PostFailure };

// ---------------------------------------------------------------------------------------------------------------
// The DOM part. Runs only when live help starts in a real interview.

function isVisible(el: Element): boolean {
  const h = el as HTMLElement;
  if (h.hidden || getComputedStyle(h).display === "none" || getComputedStyle(h).visibility === "hidden") return false;
  return h.getClientRects().length > 0;
}

function iconButton(ligature: string): HTMLButtonElement | null {
  for (const icon of Array.from(document.querySelectorAll(".google-symbols, i"))) {
    if ((icon.textContent ?? "").trim() === ligature) {
      const b = icon.closest("button");
      if (b) return b;
    }
  }
  return null;
}

function chatButton(): HTMLButtonElement | null {
  return (
    document.querySelector<HTMLButtonElement>('button[data-panel-id="2"]') ??
    document.querySelector<HTMLButtonElement>('button[aria-label^="Chat with everyone" i]') ??
    iconButton("chat")
  );
}

function chatPanel(btn: HTMLButtonElement | null): Element | null {
  const id = btn?.getAttribute("aria-controls");
  return id ? document.getElementById(id) : null;
}

export function findChatBox(): HTMLTextAreaElement | null {
  const panel = chatPanel(chatButton());
  const all = Array.from(document.querySelectorAll("textarea"));
  const i = pickChatBox(
    all.map((t) => ({
      id: t.id,
      name: t.name,
      className: typeof t.className === "string" ? t.className : "",
      ariaLabel: t.getAttribute("aria-label") ?? "",
      visible: isVisible(t),
      inChatPanel: !!panel && panel.contains(t),
      ours: !!t.closest("#vennmeet"),
    })),
  );
  return i >= 0 ? all[i] : null;
}

function sendButton(box: HTMLTextAreaElement): HTMLButtonElement | null {
  // The send button sits in the box's row: look a few levels up from the box.
  let scope: Element | null = box.parentElement;
  for (let level = 0; scope && level < 6; level++, scope = scope.parentElement) {
    for (const b of Array.from(scope.querySelectorAll("button"))) {
      const icon = b.querySelector(".google-symbols, i");
      if (isSendIcon(icon?.textContent) || /^send/i.test(b.getAttribute("aria-label") ?? "")) return b;
    }
  }
  return null;
}

function enabled(b: HTMLButtonElement): boolean {
  return !b.disabled && b.getAttribute("aria-disabled") !== "true";
}

function messageListText(): string {
  const parts: string[] = [];
  for (const el of Array.from(document.querySelectorAll('[data-message-id], [role="list"][aria-live="polite"], [aria-live="polite"]'))) {
    if (!el.closest("#vennmeet")) parts.push(el.textContent ?? "");
  }
  return parts.join("\n");
}

async function waitFor<T>(get: () => T | null | false | undefined, timeoutMs: number, stepMs = 150): Promise<T | null> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = get();
    if (v) return v;
    if (Date.now() >= end) return null;
    await new Promise((r) => setTimeout(r, stepMs));
  }
}

/** Opens the chat if needed, types the line, presses Send, and checks that it went out. */
export async function postToChat(line: string): Promise<PostResult> {
  let box = findChatBox();
  if (!box) {
    const btn = chatButton();
    if (!btn) return { ok: false, reason: "no-chat" };
    if (btn.getAttribute("aria-pressed") !== "true") btn.click();
    box = await waitFor(findChatBox, 3000);
    if (!box) return { ok: false, reason: "no-box" };
  }

  const decision = chatBoxDecision({ disabled: box.disabled || box.readOnly || box.getAttribute("aria-disabled") === "true", value: box.value });
  if (decision !== "fill") return { ok: false, reason: decision };

  box.focus();
  // The native setter, so the page's own code sees a real value change; then the input event it listens for.
  Reflect.set(HTMLTextAreaElement.prototype, "value", line, box);
  box.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: line }));

  const target = box;
  const send = await waitFor(() => {
    const b = sendButton(target);
    return b && enabled(b) ? b : null;
  }, 2500);
  if (!send) return { ok: false, reason: "no-send" };
  send.click();

  // A box that was taken off the page proves nothing: then only the message list counts.
  const ok = await waitFor(() => postedConfirmed(target.isConnected ? target.value : line, line, messageListText()), 4000);
  return ok ? { ok: true } : { ok: false, reason: "not-confirmed" };
}
