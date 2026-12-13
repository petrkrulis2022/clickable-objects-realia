// Test helpers (not exported from the package): a fake AI that answers from a script, and fixtures.
import { EXAMPLE_SET, type ExerciseSet } from "@vennmeet/exercises";
import type { LessonBrief } from "./brief.js";
import type { LessonPlan } from "./lessonDeck.js";
import type { LlmClient, LlmReply, LlmRequest } from "./llm.js";

export function fakeLlm(script: (LlmReply | string)[]) {
  const requests: LlmRequest[] = [];
  const llm: LlmClient = {
    async chat(req) {
      requests.push(structuredClone({ ...req, signal: undefined, onText: undefined }));
      const next = script[requests.length - 1];
      if (next === undefined) throw new Error(`the fake AI has no answer number ${requests.length}`);
      const reply = typeof next === "string" ? { text: next, stopped: "end" as const } : next;
      req.onText?.(reply.text, reply.text);
      return reply;
    },
  };
  return { llm, requests };
}

export const BRIEF: LessonBrief = {
  studentName: "Jana",
  level: "B1",
  minutes: 60,
  topic: "Past simple or past continuous",
  notesLanguage: "cs",
  studentLanguage: "Czech",
  teacherNotes: "She likes football.",
  materials: [
    { kind: "pdf", name: "unit5.pdf", data: "JVBERi0xLjQK" },
    { kind: "text", name: "notes.txt", text: "Unit 5. While I was walking home, it started to rain." },
    { kind: "link", url: "https://example.com/unit5", note: "the listening" },
  ],
};

export const SET: ExerciseSet = { ...structuredClone(EXAMPLE_SET), level: "B1" };

export const PLAN: LessonPlan = {
  title: "Simple or continuous?",
  aim: "Jana pozná, kdy použít prostý a kdy průběhový čas.",
  steps: [
    { title: "Rozehřátí", minutes: 5, tab: 0, say: 'Pozdravte Janu a zeptejte se: "What were you doing at eight last night?"' },
    { title: "Pravidlo", minutes: 7, tab: 0, say: 'Ukažte pravidlo a řekněte: "Simple is a fact or a habit. Continuous is in progress."' },
    { title: "Zaškrtni", minutes: 8, tab: 1, say: 'Sdílejte úlohu 1. "Read each sentence and tick the right side."', watch: "Záměna was/were." },
    { title: "Zaškrtni a přetáhni", minutes: 8, tab: 2, say: 'Úloha 2. "Tick first, then drag the words."' },
    { title: "Přetáhni", minutes: 8, tab: 3, say: 'Úloha 3. "Now only drag the words."' },
    { title: "Řekni", minutes: 8, tab: 4, say: 'Úloha 4. "Say the missing words, then type them."' },
    { title: "Přelož", minutes: 8, tab: 5, say: 'Úloha 5. "Say it in English first."' },
  ],
  ownSentences: {
    minutes: 8,
    say: 'Ptejte se a nechte Janu odpovídat celou větou: "Tell me about your weekend."',
    prompts: [
      { ask: "What were you doing at nine last night?", example: "I was watching a match." },
      { ask: "What did you do last Saturday?", example: "I played football." },
      { ask: "What will you be doing this time tomorrow?", example: "I will be sitting at work." },
      { ask: "Where do you usually go on Sundays?", example: "I usually go to my parents." },
    ],
  },
};
