import type { Bi } from "./copy";
import { store } from "./store";

// Czech and English, as on the rest of the site: text is written twice (<span class="cs"> and <span class="en">)
// and the stylesheet shows one, so switching is instant. Attributes (placeholders, labels, option text) can't hold
// two spans: they are set to the current language and updated when it changes. The choice is the site's own
// (localStorage "vm-lang"); the first time, the browser's language decides.

export type Lang = "cs" | "en";

let current: Lang = "en";
const bound = new WeakMap<Element, Map<string, Bi>>();

export function initialLang(saved: string | null, browser: string): Lang {
  if (saved === "cs" || saved === "en") return saved;
  const n = browser.toLowerCase();
  return n.startsWith("cs") || n.startsWith("sk") ? "cs" : "en";
}

export const lang = (): Lang => current;

/** The text in the current language (for attributes, confirm boxes and the like). */
export const tr = (text: Bi): string => text[current];

/** Both languages, as the site writes them: two spans, one shown. */
export function T(text: Bi): DocumentFragment {
  const f = document.createDocumentFragment();
  const cs = document.createElement("span");
  cs.className = "cs";
  cs.lang = "cs";
  cs.textContent = text.cs;
  const en = document.createElement("span");
  en.className = "en";
  en.lang = "en";
  en.textContent = text.en;
  f.append(cs, en);
  return f;
}

/** An attribute (or "textContent", for an <option>) in the current language, kept current when it changes. */
export function bindText<E extends Element>(el: E, attr: string, text: Bi): E {
  let map = bound.get(el);
  if (!map) bound.set(el, (map = new Map()));
  map.set(attr, text);
  el.setAttribute("data-bi", "");
  apply(el, attr, text);
  return el;
}

function apply(el: Element, attr: string, text: Bi) {
  if (attr === "textContent") el.textContent = text[current];
  else el.setAttribute(attr, text[current]);
}

export function setLang(l: Lang, save = true): void {
  current = l;
  document.documentElement.dataset.lang = l;
  document.documentElement.lang = l;
  if (save) store.set("vm-lang", l);
  for (const el of document.querySelectorAll("[data-bi]")) {
    for (const [attr, text] of bound.get(el) ?? []) apply(el, attr, text);
  }
  document.dispatchEvent(new CustomEvent("studio-lang"));
}

export function startLang(): void {
  setLang(initialLang(store.get("vm-lang"), navigator.language || ""), false);
}

/** Money as the allowance is shown: $0.12, or 0,12 US$ in Czech. */
export function usd(amount: number): string {
  return new Intl.NumberFormat(current === "cs" ? "cs-CZ" : "en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
}

/** A date as words in the current language: 1. ledna 2027, 1 January 2027. */
export function dayWords(isoDate: string, l: Lang = current): string {
  const d = new Date(isoDate.length === 10 ? `${isoDate}T12:00:00Z` : isoDate);
  if (Number.isNaN(d.getTime())) return isoDate;
  return new Intl.DateTimeFormat(l === "cs" ? "cs-CZ" : "en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: isoDate.length === 10 ? "UTC" : undefined }).format(d);
}

/** Both languages of a date, for T(). */
export const dayBi = (isoDate: string): Bi => ({ cs: dayWords(isoDate, "cs"), en: dayWords(isoDate, "en") });
