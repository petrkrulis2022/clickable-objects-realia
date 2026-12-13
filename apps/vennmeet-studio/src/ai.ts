import { AiError, isProviderId, providerInfo, sseData, streamChat, testConnection, type Connection, type ProviderId } from "@vennmeet/ai";
import type { LlmClient, LlmRequest, Material } from "@vennmeet/lesson-gen";

// The two AIs the studio can write with, behind the generator's one small interface:
//   - VennMeet AI: the relay's POST /studio/ai (our Claude, a monthly allowance per key), streamed as server-sent
//     events. The teacher's VennMeet key goes as Bearer.
//   - The teacher's own AI: @vennmeet/ai, straight from this browser to the provider with the teacher's own key.
//     That key is never sent to the relay.

export interface OwnAi {
  provider: ProviderId;
  model: string;
  apiKey: string;
}

/** The AI a request goes to. */
export type AiChoice = { mode: "vennmeet" } | ({ mode: "own" } & OwnAi);

/** What the studio keeps about the AI (localStorage "vm-studio-ai"): which to use, and the teacher's own, if any. */
export interface AiSettings {
  mode: "vennmeet" | "own";
  own?: OwnAi;
}

export function parseAiSettings(raw: string | null): AiSettings | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    const o = v.own as Record<string, unknown> | undefined;
    const own: OwnAi | undefined =
      o && isProviderId(o.provider) && typeof o.apiKey === "string" && o.apiKey.trim() ? { provider: o.provider, model: typeof o.model === "string" ? o.model : "", apiKey: o.apiKey } : undefined;
    if (v.mode === "vennmeet" || v.mode === "own") return { mode: own ? v.mode : "vennmeet", ...(own ? { own } : {}) };
  } catch {
    // a broken entry is as good as none
  }
  return null;
}

/** The AI to use: the teacher's choice; with no choice yet, VennMeet AI where it is switched on. */
export function activeChoice(settings: AiSettings | null, vennmeetAvailable: boolean): AiChoice | null {
  if (settings?.mode === "own" && settings.own) return { mode: "own", ...settings.own };
  if (settings?.mode === "vennmeet" || vennmeetAvailable) return { mode: "vennmeet" };
  return null;
}

/** "sk-…a1b2": enough to recognise a key, never enough to use it. */
export function maskKey(key: string): string {
  const k = key.trim();
  return k.length <= 8 ? "…" : `${k.slice(0, 3)}…${k.slice(-4)}`;
}

/** Why VennMeet AI said no: 402 the allowance is used up, 503 not switched on (or busy), or anything else. */
export class VennmeetAiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body: { resetsOn?: string; usedUsd?: number; capUsd?: number; problems?: string[] } = {},
  ) {
    super(message);
    this.name = "VennmeetAiError";
  }
}

export interface Usage {
  monthUsd: number;
  capUsd: number;
}

/** VennMeet AI through the relay. `onUsage` hears what the month's spending is after each answer. */
export function vennmeetAi(base: string, key: string, opts: { fetch?: typeof fetch; onUsage?: (u: Usage) => void } = {}): LlmClient {
  const f = opts.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  return {
    async chat(req: LlmRequest) {
      const body = {
        ...(req.system ? { system: req.system } : {}),
        messages: req.messages.map((m) => ({ role: m.role, text: m.text, ...(m.files?.length ? { files: m.files } : {}) })),
        ...(req.maxTokens ? { maxTokens: req.maxTokens } : {}),
        ...(req.effort ? { effort: req.effort } : {}),
      };
      let res: Response;
      try {
        res = await f(`${base}/studio/ai`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(body), signal: req.signal });
      } catch (e) {
        if (req.signal?.aborted || (e as Error)?.name === "AbortError") throw new AiError("aborted", "Stopped.");
        throw new AiError("network", "Couldn't reach VennMeet AI. Check the internet connection.");
      }
      if (!res.ok || !res.body) {
        let j: Record<string, unknown> = {};
        try {
          j = (await res.json()) as Record<string, unknown>;
        } catch {
          // keep the status
        }
        throw new VennmeetAiError(res.status, typeof j.error === "string" ? j.error : `VennMeet AI answered with an error (${res.status}).`, j);
      }
      let text = "";
      try {
        for await (const data of sseData(res.body)) {
          let ev: { text?: string; done?: boolean; stopped?: string; usage?: { monthUsd?: number; capUsd?: number }; error?: string };
          try {
            ev = JSON.parse(data);
          } catch {
            continue;
          }
          if (typeof ev.text === "string") {
            text += ev.text;
            req.onText?.(ev.text, text);
          } else if (ev.done) {
            if (ev.usage && typeof ev.usage.monthUsd === "number" && typeof ev.usage.capUsd === "number") opts.onUsage?.({ monthUsd: ev.usage.monthUsd, capUsd: ev.usage.capUsd });
            const stopped = ev.stopped === "length" || ev.stopped === "refusal" || ev.stopped === "other" ? ev.stopped : "end";
            return { text, stopped };
          } else if (typeof ev.error === "string") {
            throw new VennmeetAiError(502, ev.error);
          }
        }
      } catch (e) {
        if (e instanceof VennmeetAiError) throw e;
        if (req.signal?.aborted || (e as Error)?.name === "AbortError") throw new AiError("aborted", "Stopped.");
        throw new VennmeetAiError(502, "VennMeet AI stopped in the middle of its answer. Try again.");
      }
      throw new VennmeetAiError(502, "VennMeet AI stopped in the middle of its answer. Try again.");
    },
  };
}

/** The teacher's own AI: @vennmeet/ai's streamChat, as the generator's client. */
export function ownAi(conn: Connection, deps: { fetch?: typeof fetch } = {}): LlmClient {
  return { chat: (req) => streamChat(conn, req, deps) };
}

export const testOwnAi = (conn: Connection) => testConnection(conn);

/** True when this AI can't take the PDFs among the materials (Grok, through its chat API). */
export function cantReadPdfs(choice: AiChoice | null, materials: Material[]): boolean {
  return choice?.mode === "own" && !providerInfo(choice.provider).pdfInline && materials.some((m) => m.kind === "pdf");
}
