// The AI providers a teacher or an applicant can connect with their own key. The key stays in their browser (the
// extension's storage, or the studio page's) and goes straight to the provider: never to VennMeet.
//
// Facts checked against each provider's docs on 2026-12-13 (all six answer browser calls with CORS headers):
//   anthropic   api.anthropic.com/v1/messages, x-api-key + anthropic-dangerous-direct-browser-access (SDK sets it)
//   openai      api.openai.com/v1/chat/completions, Bearer, PDFs as a "file" part
//   gemini      generativelanguage.googleapis.com/v1beta, x-goog-api-key (never send Api-Revision from a browser:
//               its preflight is refused), PDFs as inlineData
//   openrouter  openrouter.ai/api/v1/chat/completions, Bearer, every model incl. Meta Muse
//   meta        api.meta.ai/v1/chat/completions, Bearer (Model API; may not be open in every country yet)
//   xai         api.x.ai/v1/chat/completions, Bearer; PDFs only through its Files API, so not inline here

export type ProviderId = "anthropic" | "openai" | "gemini" | "openrouter" | "meta" | "xai";

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  /** Where the user creates a key. */
  keyPage: string;
  /** Fast and inexpensive: what live cues and most lesson building need. */
  defaultModel: string;
  /** Suggestions for the model field; any model id the provider accepts works. */
  models: string[];
  /** Can a PDF be sent with the message? Otherwise the caller sends its text instead. */
  pdfInline: boolean;
  note?: string;
}

export const PROVIDERS: ProviderInfo[] = [
  {
    id: "anthropic",
    label: "Claude (Anthropic)",
    keyPage: "https://platform.claude.com/settings/keys",
    defaultModel: "claude-haiku-5-5",
    models: ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"],
    pdfInline: true,
  },
  {
    id: "openai",
    label: "ChatGPT (OpenAI)",
    keyPage: "https://platform.openai.com/api-keys",
    defaultModel: "gpt-6-luna",
    models: ["gpt-6-luna", "gpt-6.2-sol", "gpt-6.3-astra"],
    pdfInline: true,
  },
  {
    id: "gemini",
    label: "Gemini (Google)",
    keyPage: "https://aistudio.google.com/apikey",
    defaultModel: "gemini-3.5-flash-lite",
    models: ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-4-carbon"],
    pdfInline: true,
  },
  {
    id: "openrouter",
    label: "OpenRouter (any model)",
    keyPage: "https://openrouter.ai/settings/keys",
    defaultModel: "openai/gpt-6-luna",
    models: ["openai/gpt-6-luna", "anthropic/claude-haiku-5.5", "google/gemini-3.5-flash-lite", "meta/muse-spark-1.3", "x-ai/grok-4.3"],
    pdfInline: true,
    note: "One key for many providers, including Meta's Muse models.",
  },
  {
    id: "meta",
    label: "Muse (Meta)",
    keyPage: "https://dev.meta.ai/docs/authentication",
    defaultModel: "muse-ember-1.1",
    models: ["muse-ember-1.1", "muse-spark-1.3", "muse-wonder-1.0"],
    pdfInline: true,
    note: "Meta's Model API may not be available in your country yet; OpenRouter also offers Muse. Avoid the *-contributor models: Meta trains on what you send them.",
  },
  {
    id: "xai",
    label: "Grok (xAI)",
    keyPage: "https://console.x.ai",
    defaultModel: "grok-4.3",
    models: ["grok-4.3", "grok-4.7"],
    pdfInline: false,
  },
];

export function providerInfo(id: ProviderId): ProviderInfo {
  const p = PROVIDERS.find((x) => x.id === id);
  if (!p) throw new Error(`unknown provider ${id}`);
  return p;
}

export function isProviderId(v: unknown): v is ProviderId {
  return typeof v === "string" && PROVIDERS.some((p) => p.id === v);
}

/** The base URL of each OpenAI-compatible provider's API. */
export const OPENAI_COMPATIBLE: Partial<Record<ProviderId, string>> = {
  openai: "https://api.openai.com/v1",
  openrouter: "https://openrouter.ai/api/v1",
  meta: "https://api.meta.ai/v1",
  xai: "https://api.x.ai/v1",
};

export const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";
