import { AiError, isProviderId, streamChat, testConnection, type Connection } from "@vennmeet/ai";
import { LIVE_HELP_EFFORT, LIVE_HELP_MAX_TOKENS, type AiTestReply, type AnswerMessage, type AskMessage } from "../aiProtocol";
import { LIVE_HELP as T } from "../copy";
import { canSuggest } from "../content/liveHelp";
import { statusOf } from "./aiConnection";

// Live help's AI calls, in the service worker: the key is read here and goes to the provider, and nowhere else.
// The Meet tab sends one question per port and gets the reply back as it streams.

export interface AnswerDeps {
  load: () => Promise<Connection | null>;
  stream?: typeof streamChat;
}

/** Answers one question. Posts deltas, then done or error. Says nothing once the question was dropped (aborted). */
export async function answerQuestion(msg: AskMessage, signal: AbortSignal, post: (m: AnswerMessage) => void, deps: AnswerDeps): Promise<void> {
  // The same gate as in the Meet tab: a real interview only once the interviewer was told.
  if (!canSuggest(msg.mode, msg.disclosed === true)) {
    post({ type: "error", kind: "bad", message: T.waitingForChat });
    return;
  }
  const conn = await deps.load();
  if (!conn) {
    post({ type: "error", kind: "auth", message: T.aiHint });
    return;
  }
  if (signal.aborted) return;
  try {
    const result = await (deps.stream ?? streamChat)(conn, {
      system: String(msg.system ?? ""),
      messages: [{ role: "user", text: String(msg.user ?? "") }],
      maxTokens: LIVE_HELP_MAX_TOKENS,
      effort: LIVE_HELP_EFFORT,
      quick: true,
      signal,
      onText: (_delta, soFar) => {
        if (!signal.aborted) post({ type: "delta", soFar });
      },
    });
    if (!signal.aborted) post({ type: "done", text: result.text, stopped: result.stopped });
  } catch (e) {
    // A dropped question ends in an abort error (Claude's SDK wraps it as an API error): nobody is listening.
    if (signal.aborted) return;
    const err = e instanceof AiError ? e : new AiError("other", T.aiFailed);
    post({ type: "error", kind: err.kind, message: err.message });
  }
}

export interface TestDeps {
  load: () => Promise<Connection | null>;
  save: (conn: Connection) => Promise<void>;
  test?: typeof testConnection;
}

/** From the popup: test the key (an empty one means the saved key, same provider), and save it only if it works. */
export async function testAndSave(req: { provider: unknown; apiKey: unknown; model: unknown }, deps: TestDeps): Promise<AiTestReply> {
  if (!isProviderId(req.provider)) return { ok: false, kind: "bad", message: T.chooseProvider };
  const saved = await deps.load();
  const typed = typeof req.apiKey === "string" ? req.apiKey.trim() : "";
  const apiKey = typed || (saved?.provider === req.provider ? saved.apiKey : "");
  if (!apiKey) return { ok: false, kind: "auth", message: T.pasteKeyFirst };
  const model = typeof req.model === "string" ? req.model.trim() : "";
  const conn: Connection = { provider: req.provider, apiKey, ...(model ? { model } : {}) };
  const r = await (deps.test ?? testConnection)(conn);
  if (!r.ok) return { ok: false, kind: r.kind, message: r.message };
  await deps.save(conn);
  return { ok: true, status: statusOf(conn, true) };
}
