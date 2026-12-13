// Getting the JSON out of a model's answer. Models sometimes wrap it in a ```json fence, or say a sentence before
// it, despite being told not to: strip that defensively rather than trusting the instruction to always hold. What
// comes out is only parsed here; checking it is the caller's job.

/** The JSON text inside an answer: the fenced block if there is one, otherwise the answer trimmed. */
export function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  return (fenced ? fenced[1] : trimmed).trim();
}

/** extractJsonText, parsed. Throws (SyntaxError) if it isn't JSON. */
export function parseJsonLenient(raw: string): unknown {
  return JSON.parse(extractJsonText(raw));
}

export type JsonResult = { ok: true; value: unknown } | { ok: false; problem: string };

/**
 * The one JSON object in an answer, also when the model put a sentence before or after it. Never throws: a problem
 * says what was wrong, in words the model can act on when it is asked again.
 */
export function extractJson(raw: string): JsonResult {
  if (!raw.trim()) return { ok: false, problem: "The answer was empty. Send the JSON object." };
  const text = extractJsonText(raw);
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    // Text around the object: take from the first { to the last }.
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return { ok: true, value: JSON.parse(text.slice(start, end + 1)) };
      } catch (err) {
        return { ok: false, problem: `The answer isn't valid JSON (${err instanceof Error ? err.message : "parse error"}). Send only the JSON object.` };
      }
    }
    return { ok: false, problem: "The answer has no JSON object in it. Send only the JSON object, starting with { and ending with }." };
  }
}
