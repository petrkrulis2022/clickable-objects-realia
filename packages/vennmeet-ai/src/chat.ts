import Anthropic from "@anthropic-ai/sdk";
import { GEMINI_BASE, OPENAI_COMPATIBLE, providerInfo, type ProviderId } from "./providers";
import { sseData } from "./sse";

// One way to talk to every provider: a system prompt, the messages (text, and PDFs where the provider reads them),
// the reply streamed back as it is written. Runs in a browser page or an extension's service worker; the key is the
// user's own and is sent to the provider only.

export interface Connection {
  provider: ProviderId;
  apiKey: string;
  /** Empty: the provider's default model. */
  model?: string;
}

export interface ChatFile {
  name: string;
  mediaType: "application/pdf";
  /** Base64, no newlines. */
  data: string;
}

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  files?: ChatFile[];
}

export interface ChatRequest {
  system?: string;
  messages: ChatMessage[];
  maxTokens?: number;
  /** How much the model may think: Claude's effort, OpenAI-style reasoning effort; Gemini ignores it. */
  effort?: "low" | "medium" | "high";
  /** A short answer during a live call: as little thinking as the model allows (Claude Haiku: none). */
  quick?: boolean;
  signal?: AbortSignal;
  /** Each piece of the reply as it arrives, with everything so far. */
  onText?: (delta: string, soFar: string) => void;
}

export interface ChatResult {
  text: string;
  stopped: "end" | "length" | "refusal" | "other";
}

export type AiErrorKind = "auth" | "rate" | "network" | "bad" | "unsupported" | "aborted" | "other";

export class AiError extends Error {
  constructor(public kind: AiErrorKind, message: string, public status?: number) {
    super(message);
    this.name = "AiError";
  }
}

export interface ChatDeps {
  fetch?: typeof fetch;
}

export async function streamChat(conn: Connection, req: ChatRequest, deps: ChatDeps = {}): Promise<ChatResult> {
  const info = providerInfo(conn.provider);
  if (!conn.apiKey.trim()) throw new AiError("auth", `No ${info.label} key saved yet.`);
  if (!info.pdfInline && req.messages.some((m) => m.files?.length)) {
    throw new AiError("unsupported", `${info.label} can't read a PDF sent with a message. Send its text instead, or choose another provider.`);
  }
  const model = conn.model?.trim() || info.defaultModel;
  try {
    if (conn.provider === "anthropic") return await anthropicChat(conn.apiKey, model, req, deps);
    if (conn.provider === "gemini") return await geminiChat(conn.apiKey, model, req, deps);
    return await openAiCompatibleChat(conn.provider, conn.apiKey, model, req, deps);
  } catch (e) {
    // A stopped request (a newer question replaced it) is not a failure: say so plainly.
    if (req.signal?.aborted || (e as Error)?.name === "AbortError") throw new AiError("aborted", "Stopped.");
    throw e;
  }
}

/** A tiny request, to check that a key works before it is saved. */
export async function testConnection(conn: Connection, deps: ChatDeps = {}): Promise<{ ok: true } | { ok: false; kind: AiErrorKind; message: string }> {
  try {
    await streamChat(conn, { messages: [{ role: "user", text: "Reply with the single word: ready" }], maxTokens: 64, effort: "low" }, deps);
    return { ok: true };
  } catch (e) {
    const err = e instanceof AiError ? e : new AiError("other", String(e));
    return { ok: false, kind: err.kind, message: err.message };
  }
}

// ---------- Claude: the official SDK ----------

async function anthropicChat(apiKey: string, model: string, req: ChatRequest, deps: ChatDeps): Promise<ChatResult> {
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 1, ...(deps.fetch ? { fetch: deps.fetch } : {}) });
  const messages: Anthropic.MessageParam[] = req.messages.map((m) => ({
    role: m.role,
    content: [
      ...(m.files ?? []).map((f): Anthropic.ContentBlockParam => ({ type: "document", source: { type: "base64", media_type: f.mediaType, data: f.data } })),
      { type: "text", text: m.text },
    ],
  }));
  let text = "";
  try {
    const stream = client.messages.stream(
      {
        model,
        max_tokens: req.maxTokens ?? 16000,
        ...(req.system ? { system: req.system } : {}),
        messages,
        ...(req.effort ? { output_config: { effort: req.effort } } : {}),
        // Haiku 5.5 may switch thinking off (at effort high or below); Opus and Sonnet 5.5 refuse that, so they
        // only get the low effort.
        ...(req.quick && /^claude-haiku-5/.test(model) && req.effort !== undefined ? { thinking: { type: "disabled" as const } } : {}),
      },
      { signal: req.signal },
    );
    for await (const event of stream) {
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
        text += event.delta.text;
        req.onText?.(event.delta.text, text);
      }
    }
    const final = await stream.finalMessage();
    const stop = final.stop_reason;
    return { text, stopped: stop === "end_turn" ? "end" : stop === "max_tokens" ? "length" : stop === "refusal" ? "refusal" : "other" };
  } catch (e) {
    throw fromAnthropic(e);
  }
}

function fromAnthropic(e: unknown): AiError {
  if (e instanceof AiError) return e;
  if (e instanceof Anthropic.APIUserAbortError) return new AiError("aborted", "Stopped.");
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return new AiError("auth", "Claude refused the key. Check it, or make a new one.", e.status);
  if (e instanceof Anthropic.RateLimitError) return new AiError("rate", "Claude says: too many requests or no credit left. Try again in a moment, or check your Anthropic billing.", 429);
  if (e instanceof Anthropic.BadRequestError) return new AiError("bad", `Claude couldn't take this request: ${e.message}`, 400);
  if (e instanceof Anthropic.APIConnectionError) return new AiError("network", "Couldn't reach Claude. Check the internet connection.");
  if (e instanceof Anthropic.APIError) return new AiError("other", `Claude answered with an error (${e.status ?? "?"}).`, e.status);
  return new AiError("other", String(e));
}

// ---------- OpenAI, OpenRouter, Meta, xAI: the Chat Completions format ----------

async function openAiCompatibleChat(provider: ProviderId, apiKey: string, model: string, req: ChatRequest, deps: ChatDeps): Promise<ChatResult> {
  const base = OPENAI_COMPATIBLE[provider];
  if (!base) throw new AiError("other", `no address for ${provider}`);
  const label = providerInfo(provider).label;
  const messages: unknown[] = [];
  if (req.system) messages.push({ role: provider === "openai" ? "developer" : "system", content: req.system });
  for (const m of req.messages) {
    if (!m.files?.length) messages.push({ role: m.role, content: m.text });
    else
      messages.push({
        role: m.role,
        content: [
          ...m.files.map((f) => ({ type: "file", file: { filename: f.name, file_data: `data:${f.mediaType};base64,${f.data}` } })),
          { type: "text", text: m.text },
        ],
      });
  }
  const body: Record<string, unknown> = { model, messages, stream: true };
  // OpenAI's current models take max_completion_tokens; the others still read max_tokens.
  body[provider === "openai" ? "max_completion_tokens" : "max_tokens"] = req.maxTokens ?? 16000;
  const headers: Record<string, string> = { "content-type": "application/json", authorization: `Bearer ${apiKey}` };
  if (provider === "openrouter") headers["X-OpenRouter-Title"] = "VennMeet";
  // Reasoning effort: OpenRouter has one setting for every model (ignored where it doesn't apply). OpenAI, Meta and
  // xAI take reasoning_effort, but some of their models refuse the field: then ask once more without it.
  const effort = req.quick ? "low" : req.effort;
  if (effort && provider === "openrouter") body.reasoning = { effort };
  else if (effort) body.reasoning_effort = effort;
  const url = `${base}/chat/completions`;
  let res: Response;
  try {
    res = await send(deps, url, { method: "POST", headers, body: JSON.stringify(body), signal: req.signal }, label);
  } catch (e) {
    if (!(e instanceof AiError && e.kind === "bad" && "reasoning_effort" in body && /reason/i.test(e.message))) throw e;
    delete body.reasoning_effort;
    res = await send(deps, url, { method: "POST", headers, body: JSON.stringify(body), signal: req.signal }, label);
  }
  let text = "";
  let finish: string | null = null;
  for await (const data of sseData(res.body!)) {
    if (data === "[DONE]") break;
    let chunk: { choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[]; error?: { message?: string } };
    try {
      chunk = JSON.parse(data);
    } catch {
      continue; // keep-alive comments and the like
    }
    if (chunk.error) throw new AiError("other", `${label}: ${chunk.error.message ?? "error"}`);
    const choice = chunk.choices?.[0];
    const delta = choice?.delta?.content;
    if (delta) {
      text += delta;
      req.onText?.(delta, text);
    }
    if (choice?.finish_reason) finish = choice.finish_reason;
  }
  return { text, stopped: finish === "stop" ? "end" : finish === "length" ? "length" : finish === "content_filter" ? "refusal" : finish ? "other" : "end" };
}

// ---------- Gemini: generateContent, streamed ----------

async function geminiChat(apiKey: string, model: string, req: ChatRequest, deps: ChatDeps): Promise<ChatResult> {
  const contents = req.messages.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [...(m.files ?? []).map((f) => ({ inlineData: { mimeType: f.mediaType, data: f.data } })), { text: m.text }],
  }));
  const body = {
    contents,
    ...(req.system ? { systemInstruction: { parts: [{ text: req.system }] } } : {}),
    generationConfig: { maxOutputTokens: req.maxTokens ?? 16000 },
  };
  // No Api-Revision header: a browser preflight that lists it is refused.
  const url = `${GEMINI_BASE}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
  const res = await send(deps, url, { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": apiKey }, body: JSON.stringify(body), signal: req.signal }, "Gemini");
  let text = "";
  let finish: string | null = null;
  for await (const data of sseData(res.body!)) {
    let chunk: { candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[]; promptFeedback?: { blockReason?: string } };
    try {
      chunk = JSON.parse(data);
    } catch {
      continue;
    }
    if (chunk.promptFeedback?.blockReason) return { text, stopped: "refusal" };
    const cand = chunk.candidates?.[0];
    for (const part of cand?.content?.parts ?? []) {
      if (part.text) {
        text += part.text;
        req.onText?.(part.text, text);
      }
    }
    if (cand?.finishReason) finish = cand.finishReason;
  }
  return { text, stopped: !finish || finish === "STOP" ? "end" : finish === "MAX_TOKENS" ? "length" : finish === "SAFETY" || finish === "PROHIBITED_CONTENT" ? "refusal" : "other" };
}

// ---------- shared ----------

async function send(deps: ChatDeps, url: string, init: RequestInit, label: string): Promise<Response> {
  const f = deps.fetch ?? fetch;
  let res: Response;
  try {
    res = await f(url, init);
  } catch (e) {
    if ((e as Error)?.name === "AbortError" || init.signal?.aborted) throw new AiError("aborted", "Stopped.");
    throw new AiError("network", `Couldn't reach ${label}. Check the internet connection.`);
  }
  if (res.ok && res.body) return res;
  const detail = await res.text().then(errorDetail, () => "");
  if (res.status === 401 || res.status === 403) throw new AiError("auth", `${label} refused the key. Check it, or make a new one.${detail ? ` (${detail})` : ""}`, res.status);
  if (res.status === 429) throw new AiError("rate", `${label} says: too many requests or no credit left. Try again in a moment, or check your billing.`, 429);
  if (res.status === 400 || res.status === 404 || res.status === 422) throw new AiError("bad", `${label} couldn't take this request${detail ? `: ${detail}` : ""}.`, res.status);
  throw new AiError("other", `${label} answered with an error (${res.status}).`, res.status);
}

/** The provider's own error message, short, never the request (which could hold the key in a header echo). */
function errorDetail(body: string): string {
  try {
    const j = JSON.parse(body) as { error?: { message?: string } | string; message?: string };
    const msg = typeof j.error === "string" ? j.error : j.error?.message ?? j.message ?? "";
    return msg.slice(0, 200);
  } catch {
    return "";
  }
}
