import { C } from "../copy";
import { bi, button, el } from "../dom";
import { T } from "../i18n";
import { classifyImport } from "../importFile";
import { go } from "../nav";
import { state } from "../state";
import { titleFromDeckName } from "./newLesson";

// Advanced: import a lesson file (a deck, an exercise set, or one of each), check it, then review, publish or send
// it like a lesson the studio made. The owner prepares lessons this way himself.

export function importScreen(): HTMLElement {
  const said = el("div", { id: "import-said" });
  const summary = el("ul", { cls: "list" });
  const reviewBtn = button(C.review, () => {
    const { deck, set } = state.importDraft;
    if (!deck && !set) return;
    state.review = {
      source: "imported",
      title: deck ? titleFromDeckName(deck.name) : set!.title,
      studentName: "",
      notesLanguage: state.brief.notesLanguage,
      ...(deck ? { deck } : {}),
      ...(set ? { set } : {}),
    };
    state.importDraft = {};
    void go("review");
  }, "primary");
  reviewBtn.id = "import-review";
  const clear = button(C.startOver, () => {
    state.importDraft = {};
    render();
  }, "quiet small");

  const render = () => {
    const { deck, set } = state.importDraft;
    summary.replaceChildren(
      ...(deck ? [el("li", {}, "✓ ", T(C.importedDeck(deck.name)))] : []),
      ...(set ? [el("li", {}, "✓ ", T(C.importedSet(set.title)))] : []),
    );
    reviewBtn.disabled = !deck && !set;
    clear.style.display = deck || set ? "" : "none";
  };

  const file = el("input", { type: "file", accept: ".json,application/json", id: "import-file", cls: "visually-hidden" });
  file.addEventListener("change", async () => {
    said.replaceChildren();
    const f = file.files?.[0];
    file.value = "";
    if (!f) return;
    const result = classifyImport(await f.text());
    if (result.kind === "deck") state.importDraft.deck = result.deck;
    else if (result.kind === "set") state.importDraft.set = result.set;
    else
      said.append(
        el("div", { cls: "problem" },
          el("p", {}, T(result.kind === "bad" ? C.importBad : result.kind === "notjson" ? C.importNotJson : C.importUnknown)),
          result.kind === "bad" ? el("ul", { cls: "problems" }, ...result.problems.map((p) => el("li", { textContent: p }))) : null,
        ),
      );
    render();
  });
  render();
  return el("div", { cls: "stack" },
    bi("h1", C.navImport),
    el("section", { cls: "card" },
      el("p", {}, T(C.importLead)),
      el("div", { cls: "row" }, file, el("label", { cls: "btn", htmlFor: "import-file" }, T(C.chooseFile))),
      said,
      summary,
      el("div", { cls: "row" }, reviewBtn, clear),
    ),
  );
}
