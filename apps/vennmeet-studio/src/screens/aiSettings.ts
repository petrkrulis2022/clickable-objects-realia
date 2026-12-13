import { PROVIDERS, providerInfo, type ProviderId } from "@vennmeet/ai";
import { maskKey, testOwnAi } from "../ai";
import { C, type Bi } from "../copy";
import { bi, button, el, field, input, option, say, status } from "../dom";
import { bindText, dayBi, T } from "../i18n";
import { aiChoice, saveAiSettings, state } from "../state";

// Which AI writes the lessons: VennMeet AI (included, a monthly allowance), or the teacher's own provider and key.
// The own key is tested with a tiny request, then kept in this browser; it goes only to that provider.

const fmt = (n: number, l: "cs" | "en") => new Intl.NumberFormat(l === "cs" ? "cs-CZ" : "en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 }).format(n);
const both = (f: (l: "cs" | "en") => Bi): Bi => ({ cs: f("cs").cs, en: f("en").en });

export function aiScreen(): HTMLElement {
  const ai = state.me?.ai;
  const available = !!ai?.available;
  const active = aiChoice();

  const vmRadio = el("input", { type: "radio", name: "ai-mode", value: "vennmeet", checked: active?.mode === "vennmeet", disabled: !available, id: "ai-vennmeet" });
  const ownRadio = el("input", { type: "radio", name: "ai-mode", value: "own", checked: active?.mode === "own" || (!active && !available), id: "ai-own" });
  const modeSaid = status();
  const vmLabel = ai && available ? both((l) => C.aiVennmeet(fmt(ai.usedUsd, l), fmt(ai.capUsd, l))) : { cs: "VennMeet AI", en: "VennMeet AI" };

  // ---------- my own AI ----------
  const saved = () => state.ai?.own;
  const provider = el("select", { id: "ai-provider" });
  for (const p of PROVIDERS) provider.append(option(p.id, p.label));
  provider.value = saved()?.provider ?? PROVIDERS[0].id;
  const note = el("p", { cls: "note" });
  const keyLink = el("a", { target: "_blank", rel: "noopener noreferrer" });
  const key = input({ type: "password", autocomplete: "off", spellcheck: false, id: "ai-key" });
  const models = el("datalist", { id: "ai-models" });
  const model = input({ autocomplete: "off", spellcheck: false, id: "ai-model" });
  model.setAttribute("list", models.id);
  const stays = el("p", { cls: "note" });
  const said = status();

  function placeholder() {
    const own = saved();
    bindText(key, "placeholder", own && own.provider === provider.value ? C.apiKeySaved(maskKey(own.apiKey)) : { cs: "", en: "" });
  }
  function fill(keepModel: boolean) {
    const info = providerInfo(provider.value as ProviderId);
    note.textContent = info.note ?? "";
    note.style.display = info.note ? "" : "none";
    keyLink.href = info.keyPage;
    keyLink.replaceChildren(T(C.getKey(info.label)));
    models.replaceChildren(...info.models.map((m) => el("option", { value: m })));
    const own = saved();
    if (!keepModel) model.value = own && own.provider === info.id ? own.model : info.defaultModel;
    stays.replaceChildren(T(C.ownKeyStays(info.label)));
    placeholder();
  }
  provider.addEventListener("change", () => fill(false));
  fill(false);

  const test = button(C.testSave, async (b) => {
    const p = provider.value as ProviderId;
    const own = saved();
    const apiKey = key.value.trim() || (own && own.provider === p ? own.apiKey : "");
    if (!apiKey) return say(said, C.keyNeeded, "bad");
    b.disabled = true;
    say(said, C.testing);
    const result = await testOwnAi({ provider: p, apiKey, model: model.value.trim() });
    b.disabled = false;
    if (!result.ok) {
      said.className = "status bad";
      said.replaceChildren(T(C.aiError), " ", result.message);
      return;
    }
    saveAiSettings({ mode: "own", own: { provider: p, model: model.value.trim(), apiKey } });
    ownRadio.checked = true;
    key.value = "";
    say(said, C.connected(providerInfo(p).label), "ok");
    say(modeSaid, null);
    placeholder();
    remove.disabled = false;
  }, "primary");
  const remove = button(C.remove, () => {
    saveAiSettings({ mode: "vennmeet" });
    if (available) vmRadio.checked = true;
    else ownRadio.checked = true;
    key.value = "";
    placeholder();
    say(said, C.removed, "ok");
    remove.disabled = true;
  });
  remove.disabled = !saved();

  vmRadio.addEventListener("change", () => {
    if (!vmRadio.checked) return;
    saveAiSettings({ mode: "vennmeet", ...(saved() ? { own: saved() } : {}) });
    say(modeSaid, null);
  });
  ownRadio.addEventListener("change", () => {
    if (!ownRadio.checked) return;
    const own = saved();
    if (own) {
      saveAiSettings({ mode: "own", own });
      say(modeSaid, null);
    } else {
      say(modeSaid, C.ownNotSet);
      document.getElementById("ai-key")?.focus();
    }
  });

  const resets = ai ? dayBi(ai.resetsOn) : null;
  return el("div", { cls: "stack" },
    bi("h1", C.aiTitle),
    el("section", { cls: "card" },
      el("label", { cls: "choice" }, vmRadio, el("span", {},
        el("b", {}, T(vmLabel)),
        el("span", { cls: "note" }, T(available ? C.aiVennmeetNote : C.aiOff)),
        resets && available ? el("span", { cls: "note" }, T({ cs: C.aiResets(resets.cs).cs, en: C.aiResets(resets.en).en })) : null,
      )),
      el("label", { cls: "choice" }, ownRadio, el("span", {}, el("b", {}, T(C.aiOwn)), el("span", { cls: "note" }, T(C.aiOwnNote)))),
      modeSaid,
    ),
    el("section", { cls: "card", id: "own-ai" },
      bi("h2", C.aiOwn),
      field(C.provider, provider),
      note,
      field(C.apiKey, key),
      el("p", {}, keyLink),
      field(C.model, el("span", { cls: "with-list" }, model, models), C.modelHelp),
      stays,
      el("div", { cls: "row" }, test, remove),
      said,
    ),
  );
}
