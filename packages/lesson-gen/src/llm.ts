// The one thing the generator needs from an AI: send a system prompt and some messages, get the reply's text and
// why it stopped. The studio has two of these: the teacher's own AI (@vennmeet/ai's streamChat, straight from the
// browser to the provider) and VennMeet AI (the relay's /studio/ai). The shapes match @vennmeet/ai's ChatRequest
// and ChatResult, so streamChat fits as it is.

export interface LlmFile {
  name: string;
  mediaType: "application/pdf";
  /** Base64, no newlines. */
  data: string;
}

export interface LlmMessage {
  role: "user" | "assistant";
  text: string;
  files?: LlmFile[];
}

export interface LlmRequest {
  system?: string;
  messages: LlmMessage[];
  maxTokens?: number;
  effort?: "low" | "medium" | "high";
  signal?: AbortSignal;
  /** Each piece of the reply as it arrives, with everything so far. */
  onText?: (delta: string, soFar: string) => void;
}

export interface LlmReply {
  text: string;
  /** "length": cut off at the token limit; "refusal": the model declined. Neither is usable as it is. */
  stopped: "end" | "length" | "refusal" | "other";
}

export interface LlmClient {
  chat(req: LlmRequest): Promise<LlmReply>;
}
