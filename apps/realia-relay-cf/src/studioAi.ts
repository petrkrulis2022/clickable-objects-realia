// VennMeet AI: Claude for teachers who haven't connected their own AI. The studio sends a prompt (and sometimes
// pages of a coursebook as PDFs); the relay passes it to Anthropic with its own key and streams the reply back.
//
// What is kept: per key fingerprint and month, R2 usage/<fingerprint>/<YYYY-MM>.json with token counts and dollars,
// so each key stays inside its monthly allowance. Nothing else. The prompt, the files and the reply exist only in
// memory for the length of the call: never written to R2, never logged. The privacy page and the product rules
// depend on this; studio.test.ts checks it.
import Anthropic from "@anthropic-ai/sdk";

export const STUDIO_AI_MODEL = "claude-haiku-5-5";
/** A request (prompt plus PDFs, as base64) may be up to 20 MB. */
export const MAX_AI_BODY_BYTES = 20 * 1024 * 1024;
export const MAX_AI_MESSAGES = 20;
export const MAX_FILES_PER_MESSAGE = 5;
export const DEFAULT_MAX_TOKENS = 16_000;
export const MAX_MAX_TOKENS = 64_000;
const MAX_SYSTEM_CHARS = 100_000;
const MAX_TEXT_CHARS = 400_000;
export const MONTHLY_USD_DEFAULT = 1;

// claude-haiku-5-5, US dollars per million tokens: up to 100K input tokens in a request, and above that (the whole
// request then costs the higher rate).
const PRICE = { threshold: 100_000, small: { input: 0.1, output: 0.5 }, large: { input: 0.5, output: 2.5 } };

export type Effort = "low" | "medium" | "high";

export interface AiFile {
  name: string;
  mediaType: "application/pdf";
  /** Base64, no newlines. */
  data: string;
}

export interface AiMessage {
  role: "user" | "assistant";
  text: string;
  files?: AiFile[];
}

export interface AiRequest {
  system?: string;
  messages: AiMessage[];
  maxTokens?: number;
  effort?: Effort;
}

export interface TokenCount {
  inputTokens: number;
  outputTokens: number;
}

export interface MonthUsage extends TokenCount {
  usd: number;
}

const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

/** What a call cost, from the usage Anthropic reports. Cache reads and writes are counted as input (we use neither). */
export function costUsd(usage: { input_tokens?: number | null; output_tokens?: number | null; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null }): { tokens: TokenCount; usd: number } {
  const input = (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
  const output = usage.output_tokens ?? 0;
  const rate = input > PRICE.threshold ? PRICE.large : PRICE.small;
  return { tokens: { inputTokens: input, outputTokens: output }, usd: round6((input * rate.input + output * rate.output) / 1e6) };
}

/** Each key's allowance in US dollars a month (STUDIO_AI_MONTHLY_USD, default 1.00). */
export function capUsd(env: { STUDIO_AI_MONTHLY_USD?: string }): number {
  const n = Number(env.STUDIO_AI_MONTHLY_USD ?? MONTHLY_USD_DEFAULT);
  return Number.isFinite(n) && n >= 0 ? n : MONTHLY_USD_DEFAULT;
}

const monthOf = (now: Date) => now.toISOString().slice(0, 7);
export const usageKey = (fingerprint: string, now: Date) => `usage/${fingerprint}/${monthOf(now)}.json`;

/** 00:00 UTC on the first day of next month: when the allowance starts again. */
export function nextMonthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "1 January 2027". */
export function dayInWords(d: Date): string {
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export function allowanceUsedUp(now: Date): string {
  return `This month's VennMeet AI allowance is used up. Connect your own AI in Settings, or wait until ${dayInWords(nextMonthStart(now))}.`;
}

export async function readUsage(bucket: R2Bucket, fingerprint: string, now: Date): Promise<MonthUsage> {
  const o = await bucket.get(usageKey(fingerprint, now));
  if (!o) return { inputTokens: 0, outputTokens: 0, usd: 0 };
  try {
    const u = (await o.json()) as Partial<MonthUsage>;
    return { inputTokens: Number(u.inputTokens) || 0, outputTokens: Number(u.outputTokens) || 0, usd: Number(u.usd) || 0 };
  } catch {
    return { inputTokens: 0, outputTokens: 0, usd: 0 };
  }
}

/** Adds one call to the month's counters. (Two calls finishing at the same moment may count as one: a few cents at most.) */
export async function addUsage(bucket: R2Bucket, fingerprint: string, now: Date, call: { tokens: TokenCount; usd: number }): Promise<MonthUsage> {
  const u = await readUsage(bucket, fingerprint, now);
  const next: MonthUsage = {
    inputTokens: u.inputTokens + call.tokens.inputTokens,
    outputTokens: u.outputTokens + call.tokens.outputTokens,
    usd: round6(u.usd + call.usd),
  };
  await bucket.put(usageKey(fingerprint, now), JSON.stringify(next), { httpMetadata: { contentType: "application/json" } });
  return next;
}

const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

/** Checks the body of POST /studio/ai. Problems are short and say where; nothing from the content is repeated back. */
export function parseAiRequest(body: unknown): { ok: true; req: AiRequest } | { ok: false; problems: string[] } {
  const problems: string[] = [];
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, problems: ["the body must be a JSON object"] };
  const b = body as Record<string, unknown>;
  for (const k of Object.keys(b)) if (!["system", "messages", "maxTokens", "effort"].includes(k)) problems.push(`unknown field "${k}"`);
  const req: AiRequest = { messages: [] };
  if (b.system !== undefined) {
    if (typeof b.system !== "string" || b.system.length > MAX_SYSTEM_CHARS) problems.push(`system: text of at most ${MAX_SYSTEM_CHARS} characters`);
    else if (b.system.trim()) req.system = b.system;
  }
  if (b.maxTokens !== undefined) {
    if (!Number.isInteger(b.maxTokens) || (b.maxTokens as number) < 1 || (b.maxTokens as number) > MAX_MAX_TOKENS) problems.push(`maxTokens: a whole number from 1 to ${MAX_MAX_TOKENS}`);
    else req.maxTokens = b.maxTokens as number;
  }
  if (b.effort !== undefined) {
    if (b.effort !== "low" && b.effort !== "medium" && b.effort !== "high") problems.push('effort: "low", "medium" or "high"');
    else req.effort = b.effort;
  }
  if (!Array.isArray(b.messages) || b.messages.length < 1 || b.messages.length > MAX_AI_MESSAGES) {
    problems.push(`messages: a list of 1 to ${MAX_AI_MESSAGES} messages`);
    return { ok: false, problems };
  }
  b.messages.forEach((raw, i) => {
    const at = `messages[${i}]`;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return void problems.push(`${at}: must be an object`);
    const m = raw as Record<string, unknown>;
    for (const k of Object.keys(m)) if (!["role", "text", "files"].includes(k)) problems.push(`${at}: unknown field "${k}"`);
    if (m.role !== "user" && m.role !== "assistant") problems.push(`${at}.role: "user" or "assistant"`);
    if (typeof m.text !== "string" || m.text.length > MAX_TEXT_CHARS) problems.push(`${at}.text: text of at most ${MAX_TEXT_CHARS} characters`);
    const msg: AiMessage = { role: m.role as AiMessage["role"], text: typeof m.text === "string" ? m.text : "" };
    if (m.files !== undefined) {
      if (m.role !== "user") problems.push(`${at}.files: only a user message can have files`);
      if (!Array.isArray(m.files) || m.files.length > MAX_FILES_PER_MESSAGE) {
        problems.push(`${at}.files: a list of at most ${MAX_FILES_PER_MESSAGE} files`);
      } else {
        msg.files = [];
        m.files.forEach((f, j) => {
          const fat = `${at}.files[${j}]`;
          const file = f as Record<string, unknown> | null;
          if (!file || typeof file !== "object") return void problems.push(`${fat}: must be an object`);
          if (typeof file.name !== "string" || file.name.length > 200) problems.push(`${fat}.name: text of at most 200 characters`);
          if (file.mediaType !== "application/pdf") problems.push(`${fat}.mediaType: must be "application/pdf"`);
          if (typeof file.data !== "string" || !file.data.length || !BASE64_RE.test(file.data)) problems.push(`${fat}.data: base64, without line breaks`);
          msg.files!.push({ name: String(file.name ?? ""), mediaType: "application/pdf", data: String(file.data ?? "") });
        });
      }
    }
    if (!msg.text.trim() && !msg.files?.length) problems.push(`${at}: needs text or a file`);
    req.messages.push(msg);
  });
  if (req.messages[0]?.role !== "user") problems.push("messages[0]: the first message must be the user's");
  if (req.messages.at(-1)?.role !== "user") problems.push(`messages[${req.messages.length - 1}]: the last message must be the user's`);
  return problems.length ? { ok: false, problems: problems.slice(0, 20) } : { ok: true, req };
}

/** The studio's messages in the Messages API's shape: each file a document block, before the message's text. */
export function toAnthropicMessages(req: AiRequest): Anthropic.MessageParam[] {
  return req.messages.map((m) => {
    const content: Anthropic.ContentBlockParam[] = [];
    for (const f of m.files ?? []) {
      const doc: Anthropic.DocumentBlockParam = { type: "document", source: { type: "base64", media_type: f.mediaType, data: f.data } };
      if (f.name.trim()) doc.title = f.name.trim();
      content.push(doc);
    }
    if (m.text.trim()) content.push({ type: "text", text: m.text });
    return { role: m.role, content };
  });
}

/** Anthropic's stop reason in the words the studio's own AI client uses (packages/vennmeet-ai, ChatResult.stopped). */
export function stoppedAs(reason: string | null | undefined): "end" | "length" | "refusal" | "other" {
  return reason === "end_turn" ? "end" : reason === "max_tokens" ? "length" : reason === "refusal" ? "refusal" : "other";
}

export interface StreamOptions {
  apiKey: string;
  /** For tests: Anthropic's answers come from here instead of the network. */
  fetch?: typeof fetch;
}

/** Thrown before anything was streamed: the HTTP status and message to answer with. */
export class AiStartError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Starts the call and waits for Anthropic's first event, so that a refusal (bad request, overloaded, wrong key)
 * becomes a proper HTTP answer. Then returns the stream and the first event, for streamReply.
 */
export async function startAi(req: AiRequest, opts: StreamOptions) {
  const client = new Anthropic({ apiKey: opts.apiKey, fetch: opts.fetch, logLevel: "off" });
  const params: Anthropic.MessageStreamParams = {
    model: STUDIO_AI_MODEL,
    max_tokens: req.maxTokens ?? DEFAULT_MAX_TOKENS,
    messages: toAnthropicMessages(req),
  };
  if (req.system) params.system = req.system;
  if (req.effort) params.output_config = { effort: req.effort };
  const stream = client.messages.stream(params);
  const events = stream[Symbol.asyncIterator]();
  try {
    const first = await events.next();
    return { stream, events, first };
  } catch (err) {
    stream.abort();
    throw startError(err);
  }
}

function startError(err: unknown): AiStartError {
  if (err instanceof Anthropic.APIError) {
    const status = err.status ?? 0;
    // Only the status reaches the log: never the message, which can quote the request.
    console.log(`[studio-ai] Anthropic answered ${status}`);
    if (status === 400 || status === 413) {
      const why = (err.apiMessage ?? "").slice(0, 300);
      return new AiStartError(status === 413 ? 413 : 400, `VennMeet AI couldn't take this request${why ? `: ${why}` : "."}`);
    }
    if (status === 429 || status === 529 || status >= 500) return new AiStartError(503, "VennMeet AI is busy right now. Try again in a minute.");
    return new AiStartError(502, "VennMeet AI isn't available right now. Try again later, or connect your own AI in Settings.");
  }
  console.log(`[studio-ai] no answer from Anthropic (${err instanceof Error ? err.name : "error"})`);
  return new AiStartError(502, "VennMeet AI didn't answer. Try again in a moment.");
}

type Started = Awaited<ReturnType<typeof startAi>>;

/**
 * Streams the reply as server-sent events: `data: {"text": "..."}` for each piece, then
 * `data: {"done": true, "stopped": ..., "usage": {...}}`, or `data: {"error": "..."}` if the call broke off.
 * The call's tokens are added to the month's usage before the last event, also when the browser has gone away
 * (then the call is stopped, and what was used so far is counted).
 */
export function streamReply(
  started: Started,
  record: (call: { tokens: TokenCount; usd: number }) => Promise<MonthUsage>,
  cap: number,
): { body: ReadableStream<Uint8Array>; done: Promise<void> } {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();
  let browserGone = false;
  const send = async (event: unknown) => {
    if (browserGone) return;
    try {
      await writer.write(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
    } catch {
      browserGone = true;
    }
  };
  const { stream, events } = started;

  const done = (async () => {
    let counted = false;
    const count = async () => {
      if (counted) return null;
      counted = true;
      const usage = stream.currentMessage?.usage;
      if (!usage) return null;
      return { call: costUsd(usage), month: await record(costUsd(usage)) };
    };
    try {
      let next = started.first;
      while (!next.done) {
        const event = next.value;
        if (event.type === "content_block_delta" && event.delta.type === "text_delta") await send({ text: event.delta.text });
        if (browserGone) {
          stream.abort();
          await count();
          return;
        }
        next = await events.next();
      }
      const message = await stream.finalMessage();
      const call = costUsd(message.usage);
      counted = true;
      const month = await record(call);
      await send({
        done: true,
        stopped: stoppedAs(message.stop_reason),
        usage: { inputTokens: call.tokens.inputTokens, outputTokens: call.tokens.outputTokens, usd: call.usd, monthUsd: month.usd, capUsd: cap },
      });
    } catch (err) {
      if (!stream.ended) stream.abort();
      console.log(`[studio-ai] the reply broke off (${err instanceof Error ? err.name : "error"})`);
      try {
        await count();
      } catch {
        // the usage write failed too; nothing more to do
      }
      await send({ error: "VennMeet AI stopped in the middle of its answer. Try again." });
    } finally {
      try {
        await writer.close();
      } catch {
        // the browser is gone
      }
    }
  })();
  return { body: readable, done };
}
