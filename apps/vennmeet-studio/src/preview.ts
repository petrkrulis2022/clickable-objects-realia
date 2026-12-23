import type { ExerciseSet, ExerciseTab, GapItem } from "@vennmeet/exercises";
import type { Card, Deck } from "@vennmeet/shared";
import { C } from "./copy";
import { bi, el } from "./dom";
import { T } from "./i18n";
import { narrativeNodes } from "./narrative";

// The review's previews: the exercise set as a readable list per tab, the same set in the real homework player (a
// frame of /x/preview, same origin, given the set by postMessage), and the teacher's deck as cards.

/** "At nine o'clock last night I ___ (watch) a film." with the gap shown as a line. */
function gapLine(item: GapItem): Node[] {
  const out: Node[] = [];
  if (item.before) out.push(document.createTextNode(`${item.before} `));
  out.push(el("span", { cls: "gap", textContent: "_____" }));
  if (item.hint) out.push(document.createTextNode(` (${item.hint})`));
  if (item.after) out.push(document.createTextNode(/^[.,!?;:]/.test(item.after) && !item.hint ? item.after : ` ${item.after}`));
  return out;
}

function tabBlock(tab: ExerciseTab, i: number): HTMLElement {
  const box = el("details", { cls: "tabbox", open: i === 0 });
  const kind = C.kind[tab.kind];
  box.append(el("summary", {}, el("b", { textContent: `${i + 1} · ${tab.title}` }), " ", el("span", { cls: "kind" }, T(kind)), " ", el("span", { cls: "note" }, T(C.items(tab.items.length)))));
  if (tab.instructions) box.append(el("p", { cls: "note", textContent: tab.instructions }));
  if ("choices" in tab) box.append(el("p", { cls: "choices", textContent: tab.choices.join(" / ") }));
  const list = el("ol", { cls: "items" });
  if (tab.kind === "read") {
    box.append(el("details", { cls: "reading" }, el("summary", {}, T(C.readText)), ...tab.text.split(/\n\s*\n/).map((p) => el("p", { textContent: p }))));
    for (const item of tab.items) {
      list.append(
        el("li", {},
          el("span", { textContent: item.question }),
          el("ol", { cls: "opts", type: "A" }, ...item.options.map((o, k) => el("li", { cls: k === item.answer ? "answer" : "", textContent: o }))),
        ),
      );
    }
  } else if (tab.kind === "translate" || tab.kind === "correct") {
    for (const item of tab.items) {
      list.append(
        el("li", {},
          el("span", { textContent: item.prompt }),
          el("span", { cls: "answer", textContent: ` → ${item.answer}` }),
          item.accept?.length ? el("span", { cls: "note" }, " (", T(C.alsoRight), `: ${item.accept.join(" · ")})`) : null,
        ),
      );
    }
  } else {
    for (const item of tab.items) {
      const label = "choices" in tab && item.choice !== undefined ? `${tab.choices[item.choice]}: ` : "";
      list.append(
        el("li", {},
          ...gapLine(item),
          el("span", { cls: "answer", textContent: ` → ${label}${item.answer}` }),
          item.accept?.length ? el("span", { cls: "note" }, " (", T(C.alsoRight), `: ${item.accept.join(" · ")})`) : null,
          item.distractor && tab.kind !== "choose" && tab.kind !== "say" ? el("span", { cls: "note" }, " · ", T(C.wrongWord), `: ${item.distractor}`) : null,
        ),
      );
    }
  }
  box.append(list);
  if ((tab.kind === "drag" || tab.kind === "choose-drag") && tab.extraWords?.length) {
    box.append(el("p", { cls: "note" }, T(C.extraWords), `: ${tab.extraWords.join(" · ")}`));
  }
  return box;
}

export function setList(set: ExerciseSet): HTMLElement {
  return el("div", { cls: "setlist" },
    el("h3", { textContent: set.title }),
    el("p", { cls: "note", textContent: [set.level, set.topic, set.studentLanguage].filter(Boolean).join(" · ") }),
    set.rule ? el("div", { cls: "rule" }, el("b", {}, T(C.rule)), el("p", { textContent: set.rule })) : null,
    ...set.tabs.map(tabBlock),
  );
}

/**
 * The set in the real player: /x/preview in a frame. The player says it is ready, then gets the set (same origin
 * only, both ways) and checks it with the same validator as a published set.
 */
export function studentPreview(set: ExerciseSet): HTMLElement {
  const frame = el("iframe", { cls: "player", src: "/x/preview", title: "VennMeet homework preview" });
  const onMessage = (e: MessageEvent) => {
    if (e.origin !== location.origin || e.source !== frame.contentWindow) return;
    if ((e.data as { type?: string })?.type !== "vennmeet-preview-ready") return;
    frame.contentWindow?.postMessage({ type: "vennmeet-preview", set }, location.origin);
  };
  window.addEventListener("message", onMessage);
  // Stop listening once the frame leaves the page.
  const watch = new MutationObserver(() => {
    if (!frame.isConnected) {
      window.removeEventListener("message", onMessage);
      watch.disconnect();
    }
  });
  queueMicrotask(() => watch.observe(document.body, { childList: true, subtree: true }));
  return frame;
}

function cardBody(card: Card): Node[] {
  switch (card.kind) {
    case "note":
      return [el("p", {}, ...narrativeNodes(card.text))];
    case "phrase":
      return [el("p", {}, el("b", { cls: "say", textContent: card.text }))];
    case "list":
      return [el("ul", {}, ...card.lines.map((l) => el("li", {}, ...narrativeNodes(l))))];
    case "checklist":
      return [el("ul", { cls: "checks" }, ...card.items.map((i) => el("li", {}, ...narrativeNodes(i.text))))];
    case "number":
      return [el("p", {}, el("b", { textContent: card.value }), card.spoken ? ` (${card.spoken})` : "")];
    case "goal":
      return [el("p", { textContent: card.want }), ...(card.walkAway ? [el("p", { cls: "note", textContent: card.walkAway })] : [])];
    default:
      return [];
  }
}

export function deckView(deck: Deck): HTMLElement {
  return el("div", { cls: "deck" },
    el("h3", { textContent: deck.name }),
    ...deck.sections.map((s, i) =>
      el("section", { cls: "deck-section" },
        el("h4", { textContent: `${i + 1} · ${s.title}` }),
        ...s.cards.map((c) => el("div", { cls: `deck-card k-${c.kind}` }, "title" in c && c.title ? el("div", { cls: "card-title", textContent: c.title }) : null, ...cardBody(c))),
      ),
    ),
  );
}

export const emptyNote = (text: typeof C.noSet) => bi("p", text, "note");
