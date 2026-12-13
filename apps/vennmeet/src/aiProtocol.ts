import type { LiveHelpMode } from "./content/liveHelp";

// How the popup, the Meet tab and the service worker talk about live help. Only the service worker ever holds the
// applicant's AI key: it reads it from chrome.storage.local and sends it to the provider, nowhere else. The popup
// sends a new key to be tested and saved; the Meet tab only ever gets "connected to <provider>", never the key.
//
// This file imports nothing that runs (no @vennmeet/ai), so the content script can use it without pulling in any
// provider code.

/** chrome.storage.local only (never sync): { provider, apiKey, model }. */
export const AI_KEY = "venn.ai";
/** chrome.storage.local: the job ad the applicant pasted, plain text. */
export const JOB_AD_KEY = "venn.jobAd";
export const JOB_AD_MAX_CHARS = 8000;

/** One port per question, from the Meet tab to the service worker. Disconnecting it stops the answer. */
export const LIVE_HELP_PORT = "venn.liveHelp";
/** Cues are short: a story title and three lines of at most eight words. */
// Cues are a few dozen words, but "thinking" models count their reasoning in this allowance too: leave room.
export const LIVE_HELP_MAX_TOKENS = 1000;
export const LIVE_HELP_EFFORT = "low" as const;

export interface AskMessage {
  type: "ask";
  system: string;
  user: string;
  /** The service worker checks canSuggest(mode, disclosed) again before it calls the AI. */
  mode: LiveHelpMode;
  disclosed: boolean;
}

export type AnswerMessage =
  | { type: "delta"; soFar: string }
  | { type: "done"; text: string; stopped: string }
  | { type: "error"; kind: string; message: string };

export type AiStatus =
  | { connected: false }
  | {
      connected: true;
      provider: string;
      label: string;
      model: string;
      /** For the popup only (e.g. "sk-…abcd"); a Meet tab never gets it. */
      masked?: string;
    };

export type AiRequest =
  | { type: "venn.ai.status" }
  /** From the popup: test this key (empty: the saved one, same provider) and save it only if it works. */
  | { type: "venn.ai.test"; provider: string; apiKey: string; model: string }
  | { type: "venn.ai.remove" };

export type AiTestReply = { ok: true; status: AiStatus } | { ok: false; kind: string; message: string };
