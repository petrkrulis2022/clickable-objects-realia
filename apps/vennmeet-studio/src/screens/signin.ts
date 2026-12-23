import { C } from "../copy";
import { bi, button, el, field, input, say, status } from "../dom";
import { T } from "../i18n";
import { go } from "../nav";
import { Relay, RelayError } from "../relay";
import { state } from "../state";
import { store } from "../store";

// Sign in: the teacher's VennMeet key (the extension's "Your key", or a pilot key). /studio/me says whose plan it
// is and how much VennMeet AI is left; the key is then kept in this browser until Sign out.

/** Checks a key with the relay and, if it works, keeps it. Returns null on success, or what to say. */
export async function signIn(key: string): Promise<typeof C.keyUnknown | null> {
  const relay = new Relay(state.relayBase, key);
  try {
    state.me = await relay.me();
  } catch (err) {
    if (err instanceof RelayError && err.status === 401) return C.keyUnknown;
    if (err instanceof RelayError && err.status === 0) return C.offline;
    return C.somethingWrong;
  }
  state.key = key;
  state.relay = relay;
  store.set("vm-studio-key", key);
  return null;
}

export function signInScreen(): HTMLElement {
  const key = input({ type: "password", autocomplete: "off", spellcheck: false, id: "studio-key", placeholder: "vmk_…" });
  const said = status();
  const go1 = button(C.signIn, async (b) => {
    const k = key.value.trim();
    if (!k) return say(said, C.keyMissing, "bad");
    b.disabled = true;
    say(said, C.checking);
    const problem = await signIn(k);
    b.disabled = false;
    if (problem) return say(said, problem, "bad");
    void go("new");
  }, "primary");
  key.addEventListener("keydown", (e) => e.key === "Enter" && go1.click());
  const form = el("section", { cls: "card narrow signin" },
    bi("h1", C.appName),
    el("p", { cls: "lead" }, T(C.signInLead)),
    field(C.keyLabel, key, C.keyHelp),
    el("p", { cls: "note" }, T(C.keyStays)),
    el("p", { cls: "note" }, el("a", { href: "/guide/studio/", target: "_blank", rel: "noopener" }, T(C.guideLine))),
    el("div", { cls: "row" }, go1),
    said,
  );
  queueMicrotask(() => key.focus());
  return form;
}
