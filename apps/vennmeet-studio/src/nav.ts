import { C, type Bi } from "./copy";
import { el } from "./dom";
import { dayBi, lang, setLang, T, usd, type Lang } from "./i18n";
import { signOutState, state } from "./state";

// The page's frame (the header, the navigation, the language switch) and moving between screens. Screens register
// themselves here (main.ts), so they can send the teacher to each other without importing each other.

export type Screen = "signin" | "new" | "review" | "lessons" | "ai" | "import";

const screens = new Map<Screen, () => HTMLElement | Promise<HTMLElement>>();
let current: Screen = "signin";
let root: HTMLElement;
const header = el("header", { cls: "top" });
const main = el("main", { cls: "wrap" });

export function register(name: Screen, render: () => HTMLElement | Promise<HTMLElement>): void {
  screens.set(name, render);
}

export function mount(at: HTMLElement): void {
  root = at;
  root.replaceChildren(header, main);
}

export const currentScreen = () => current;

export async function go(name: Screen): Promise<void> {
  current = state.key ? name : "signin";
  renderHeader();
  const render = screens.get(current)!;
  main.replaceChildren(await render());
  main.dataset.screen = current;
  window.scrollTo(0, 0);
}

// The Venn mark, as on the site (constant markup, never anyone's text).
const LOGO =
  '<svg viewBox="0 0 100 100" role="presentation" focusable="false"><defs><clipPath id="vc"><rect x="31" y="4" width="38" height="92" rx="19" transform="rotate(-45 50 50)"/></clipPath></defs><g clip-path="url(#vc)"><rect x="31" y="4" width="38" height="92" rx="19" transform="rotate(45 50 50)" fill="#2f62e8"/></g><g fill="none" stroke="currentColor" stroke-width="7"><rect x="31" y="4" width="38" height="92" rx="19" transform="rotate(45 50 50)"/><rect x="31" y="4" width="38" height="92" rx="19" transform="rotate(-45 50 50)"/></g><circle cx="50" cy="50" r="13" fill="#2f62e8" stroke="currentColor" stroke-width="5"/></svg>';

function brand(): HTMLElement {
  const a = el("a", { cls: "brand", href: "/" });
  a.setAttribute("aria-label", "VennMeet");
  const mark = el("span", { cls: "mark" });
  mark.innerHTML = LOGO;
  a.append(mark, "VennMeet", el("span", { cls: "sub" }, T({ cs: "Studio", en: "Studio" })));
  return a;
}

function langSwitch(): HTMLElement {
  const g = el("div", { cls: "lang" });
  g.setAttribute("role", "group");
  g.setAttribute("aria-label", "Jazyk / Language");
  for (const l of ["cs", "en"] as Lang[]) {
    const b = el("button", { type: "button", textContent: l.toUpperCase() });
    b.dataset.l = l;
    b.setAttribute("aria-pressed", String(lang() === l));
    b.addEventListener("click", () => {
      setLang(l);
      g.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.l === l)));
    });
    g.append(b);
  }
  return g;
}

function planText(): Bi | null {
  const me = state.me;
  if (!me) return null;
  const plan = me.plan === "master" ? C.planMaster : me.plan === "pilot" ? C.planPilot : C.planPaid;
  if (me.plan === "paid" && me.until) {
    const until = C.planUntil("");
    const d = dayBi(me.until);
    return { cs: `${plan.cs}, ${until.cs}${d.cs}`, en: `${plan.en}, ${until.en}${d.en}` };
  }
  return plan;
}

/** "VennMeet AI: $0.12 of $1.00 this month", in both languages. */
export function allowanceText(): Bi | null {
  const ai = state.me?.ai;
  if (!ai) return null;
  if (!ai.available) return C.aiOff;
  const fmt = (n: number, l: Lang) => new Intl.NumberFormat(l === "cs" ? "cs-CZ" : "en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 }).format(n);
  return { cs: C.allowance(fmt(ai.usedUsd, "cs"), fmt(ai.capUsd, "cs")).cs, en: C.allowance(fmt(ai.usedUsd, "en"), fmt(ai.capUsd, "en")).en };
}

export function renderHeader(): void {
  const kids: Node[] = [brand()];
  if (state.key) {
    const nav = el("nav", { cls: "tabs" });
    nav.setAttribute("aria-label", "Studio");
    const item = (name: Screen, text: Bi) => {
      const b = el("button", { type: "button", id: `nav-${name}`, cls: current === name || (name === "new" && current === "review") ? "on" : "" }, T(text));
      if (current === name) b.setAttribute("aria-current", "page");
      b.addEventListener("click", () => void go(name));
      return b;
    };
    nav.append(item("new", C.navNew), item("lessons", C.navLessons), item("ai", C.navAi), item("import", C.navImport));
    kids.push(nav);
  }
  const right = el("div", { cls: "right" });
  if (state.key && state.me) {
    const plan = planText();
    const allowance = allowanceText();
    right.append(el("div", { cls: "plan" }, plan ? el("b", {}, T(plan)) : null, allowance ? el("span", {}, T(allowance)) : null));
  }
  right.append(el("a", { cls: "btn quiet small", href: "/guide/studio/", target: "_blank", rel: "noopener", id: "guide-link" }, T(C.guide)));
  right.append(langSwitch());
  if (state.key) {
    const out = el("button", { type: "button", cls: "quiet small" }, T(C.signOut));
    out.addEventListener("click", () => {
      signOutState();
      void go("signin");
    });
    right.append(out);
  }
  kids.push(right);
  header.replaceChildren(el("div", { cls: "bar" }, ...kids));
}

/** Money in the current language (for places that are rebuilt anyway). */
export const money = usd;
