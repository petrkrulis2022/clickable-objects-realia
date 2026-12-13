import { AiError, providerInfo } from "@vennmeet/ai";
import type { LlmClient } from "@vennmeet/lesson-gen";
import { ownAi, vennmeetAi, VennmeetAiError, type Usage } from "./ai";
import { C, type Bi } from "./copy";
import { button, el } from "./dom";
import { dayBi, T } from "./i18n";
import { go, renderHeader } from "./nav";
import { RelayError } from "./relay";
import { aiChoice, state } from "./state";

// Choosing the AI client for a request, naming it, and saying plainly why it couldn't answer, with the way out
// (connect your own AI) when VennMeet AI is used up or not switched on.

/** The client for the teacher's choice, or null if none is set up. */
export function currentClient(): LlmClient | null {
  const choice = aiChoice();
  if (!choice) return null;
  if (choice.mode === "own") return ownAi({ provider: choice.provider, apiKey: choice.apiKey, model: choice.model });
  return vennmeetAi(state.relayBase, state.key, {
    onUsage: (u: Usage) => {
      if (state.me) {
        state.me.ai.usedUsd = u.monthUsd;
        state.me.ai.capUsd = u.capUsd;
        renderHeader();
      }
    },
  });
}

/** The AI in use, by name. */
export function aiLabel(): Bi {
  const choice = aiChoice();
  if (!choice) return C.ownNotSet;
  if (choice.mode === "vennmeet") return { cs: "VennMeet AI", en: "VennMeet AI" };
  const label = providerInfo(choice.provider).label;
  return { cs: `${label}, váš vlastní klíč`, en: `${label}, your own key` };
}

export interface Failure {
  message: Bi;
  /** The provider's or server's own words (English), shown under the message. */
  detail?: string;
  offerOwn: boolean;
}

/** Why an AI request failed, in the teacher's words. */
export function aiFailure(err: unknown): Failure {
  if (err instanceof VennmeetAiError) {
    if (err.status === 402) {
      const date = err.body.resetsOn ?? state.me?.ai.resetsOn ?? "";
      const d = dayBi(date);
      if (state.me && typeof err.body.usedUsd === "number") state.me.ai.usedUsd = err.body.usedUsd;
      renderHeader();
      return { message: { cs: C.allowanceUsed(d.cs).cs, en: C.allowanceUsed(d.en).en }, offerOwn: true };
    }
    if (err.status === 503 && /switched on/i.test(err.message)) return { message: C.aiNotOn, offerOwn: true };
    if (err.status === 401 || err.status === 403) return { message: C.keyRefused, detail: err.message, offerOwn: false };
    return { message: C.aiError, detail: err.message, offerOwn: err.status === 503 };
  }
  if (err instanceof AiError) {
    if (err.kind === "unsupported") return { message: C.grokPdf, offerOwn: false };
    if (err.kind === "aborted") return { message: C.stopped, offerOwn: false };
    return { message: C.aiError, detail: err.message, offerOwn: false };
  }
  if (err instanceof RelayError) return { message: err.status === 0 ? C.offline : C.serverSaid, detail: err.status === 0 ? undefined : err.message, offerOwn: false };
  return { message: C.somethingWrong, detail: err instanceof Error ? err.message : String(err), offerOwn: false };
}

/** A failure as a box: the message, the detail, and "Connect your own AI" where it helps. */
export function failureBox(f: Failure): HTMLElement {
  return el(
    "div",
    { cls: "problem" },
    el("p", {}, T(f.message)),
    f.detail ? el("p", { cls: "detail", textContent: f.detail }) : null,
    f.offerOwn ? button(C.connectOwn, () => void go("ai"), "small") : null,
  );
}
