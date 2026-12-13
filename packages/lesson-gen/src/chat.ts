import { MAX_CHAT_TURNS, materialsPart, type ChatTurn, type LessonBrief } from "./brief.js";
import type { LlmMessage, LlmRequest } from "./llm.js";
import { chatSystemPrompt } from "./prompts.js";

// The planning chat's request: the system prompt, then the chat with the brief and the materials in front of the
// teacher's first remaining message (sent again with every turn, as these APIs keep no memory between calls).

/**
 * The request for the chat's next answer. `history` ends with the teacher's newest message. Only the last
 * MAX_CHAT_TURNS turns go, starting with one of the teacher's.
 */
export function chatRequest(brief: LessonBrief, history: ChatTurn[]): LlmRequest {
  let turns = history.slice(-MAX_CHAT_TURNS);
  while (turns.length && turns[0].role !== "user") turns = turns.slice(1);
  if (!turns.length || turns[turns.length - 1].role !== "user") throw new Error("The chat must end with the teacher's message.");
  const m = materialsPart(brief);
  const first: LlmMessage = {
    role: "user",
    text: `MATERIALS FROM THE TEACHER\n${m.text}\n\nTHE TEACHER'S MESSAGE\n${turns[0].text}`,
    ...(m.files.length ? { files: m.files } : {}),
  };
  const messages: LlmMessage[] = [first, ...turns.slice(1).map((t) => ({ role: t.role, text: t.text }))];
  return { system: chatSystemPrompt(brief), messages, maxTokens: 4000, effort: "low" };
}
