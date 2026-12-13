import { extractJson } from "./json.js";
import type { LlmClient, LlmMessage, LlmRequest } from "./llm.js";

// Never use an answer that hasn't been checked. Ask; parse; check. If the answer has problems, ask once more with
// the problems listed; if the second answer has problems too, stop with an error that carries them and the raw
// answer, so the teacher sees exactly what came back. A refusal or an answer cut off at the length limit is
// reported as what it is, at once: asking again wouldn't change either.

export type GenerationErrorKind = "refusal" | "length" | "invalid";

export interface Attempt {
  raw: string;
  problems: string[];
}

export class GenerationError extends Error {
  constructor(
    readonly kind: GenerationErrorKind,
    message: string,
    /** What was wrong with the last answer (invalid only). */
    readonly problems: string[] = [],
    /** The last answer, exactly as it came. */
    readonly raw = "",
    /** Every answer that didn't pass, in order. */
    readonly attempts: Attempt[] = [],
  ) {
    super(message);
    this.name = "GenerationError";
  }
}

export type Checked<T> = { ok: true; value: T } | { ok: false; problems: string[] };

export type ProgressEvent =
  | { stage: "asking"; attempt: 1 | 2 }
  | { stage: "writing"; attempt: 1 | 2; chars: number }
  | { stage: "checking"; attempt: 1 | 2 }
  | { stage: "done"; attempt: 1 | 2 };

export interface GenerateOptions {
  signal?: AbortSignal;
  onProgress?: (event: ProgressEvent) => void;
}

/** At most this many problems go back to the model (and to the teacher). */
const MAX_PROBLEMS = 40;

export function fixRequestText(problems: string[]): string {
  return [
    "Your JSON can't be used yet. Fix these problems and send the whole corrected JSON object again, with nothing before or after it:",
    ...problems.slice(0, MAX_PROBLEMS).map((p) => `- ${p}`),
  ].join("\n");
}

/**
 * Asks for JSON, checks it with `check`, and asks once more if it has problems. `what` names the thing being made,
 * for error messages ("the exercise set").
 */
export async function generateChecked<T>(llm: LlmClient, request: LlmRequest, check: (value: unknown) => Checked<T>, what: string, opts: GenerateOptions = {}): Promise<T> {
  const attempts: Attempt[] = [];
  let messages: LlmMessage[] = request.messages;
  for (const attempt of [1, 2] as const) {
    opts.onProgress?.({ stage: "asking", attempt });
    const reply = await llm.chat({
      ...request,
      messages,
      signal: opts.signal ?? request.signal,
      onText: (delta, soFar) => {
        request.onText?.(delta, soFar);
        opts.onProgress?.({ stage: "writing", attempt, chars: soFar.length });
      },
    });
    if (reply.stopped === "refusal") {
      throw new GenerationError("refusal", `The AI declined to write ${what}.`, [], reply.text, attempts);
    }
    if (reply.stopped === "length") {
      throw new GenerationError("length", `The AI's answer was cut off before the end of ${what}: it was too long.`, [], reply.text, attempts);
    }
    opts.onProgress?.({ stage: "checking", attempt });
    const parsed = extractJson(reply.text);
    const checked: Checked<T> = parsed.ok ? check(parsed.value) : { ok: false, problems: [parsed.problem] };
    if (checked.ok) {
      opts.onProgress?.({ stage: "done", attempt });
      return checked.value;
    }
    const problems = checked.problems.slice(0, MAX_PROBLEMS);
    attempts.push({ raw: reply.text, problems });
    if (attempt === 2) {
      throw new GenerationError("invalid", `${what[0].toUpperCase()}${what.slice(1)} still had problems after a second try.`, problems, reply.text, attempts);
    }
    // An empty assistant message is refused by some APIs: say that it was empty instead.
    messages = [...request.messages, { role: "assistant", text: reply.text.trim() ? reply.text : "(empty answer)" }, { role: "user", text: fixRequestText(problems) }];
  }
  /* c8 ignore next */
  throw new Error("unreachable");
}
