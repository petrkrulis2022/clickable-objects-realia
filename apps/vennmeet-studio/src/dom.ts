import type { Bi } from "./copy";
import { bindText, T } from "./i18n";

// Small DOM helpers. Text only: nothing from a teacher, an AI or the relay is ever put on the page as HTML.

type Kid = Node | string | null | undefined | false;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { cls?: string } = {}, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  const { cls, ...rest } = props;
  if (cls) e.className = cls;
  Object.assign(e, rest);
  for (const k of kids) if (k !== null && k !== undefined && k !== false) e.append(k);
  return e;
}

/** An element whose text is both languages. */
export function bi<K extends keyof HTMLElementTagNameMap>(tag: K, text: Bi, cls = ""): HTMLElementTagNameMap[K] {
  const e = el(tag, {}, T(text));
  if (cls) e.className = cls;
  return e;
}

export function button(text: Bi, onClick: (b: HTMLButtonElement) => void, cls = ""): HTMLButtonElement {
  const b = el("button", { type: "button", cls }, T(text));
  b.addEventListener("click", () => onClick(b));
  return b;
}

/** A button's label replaced (both languages). */
export function relabel(b: HTMLElement, text: Bi): void {
  b.replaceChildren(T(text));
}

/** A labelled field: <label>text<input></label>. */
export function field(label: Bi, control: HTMLElement, help?: Bi): HTMLLabelElement {
  return el("label", { cls: "field" }, el("span", { cls: "lbl" }, T(label)), control, help ? el("span", { cls: "help" }, T(help)) : null);
}

export function input(props: Partial<HTMLInputElement> = {}, placeholder?: Bi): HTMLInputElement {
  const i = el("input", props);
  if (placeholder) bindText(i, "placeholder", placeholder);
  return i;
}

export function textarea(props: Partial<HTMLTextAreaElement> = {}, placeholder?: Bi): HTMLTextAreaElement {
  const t = el("textarea", props);
  if (placeholder) bindText(t, "placeholder", placeholder);
  return t;
}

export function option(value: string, text: Bi | string): HTMLOptionElement {
  const o = el("option", { value });
  if (typeof text === "string") o.textContent = text;
  else bindText(o, "textContent", text);
  return o;
}

/** A status line: role=status, plain or as a problem. */
export function status(cls = ""): HTMLParagraphElement {
  const p = el("p", { cls: `status ${cls}`.trim() });
  p.setAttribute("role", "status");
  return p;
}

export function say(p: HTMLElement, text: Bi | null, kind: "" | "ok" | "bad" = ""): void {
  p.className = `status ${kind}`.trim();
  p.replaceChildren(...(text ? [T(text)] : []));
}

/** Copies text; true if it worked. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Saves a blob as a download. */
export function download(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** A file-name-safe version of a title. */
export function slug(text: string): string {
  return (
    text
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "lesson"
  );
}
