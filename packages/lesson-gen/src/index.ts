// @vennmeet/lesson-gen: one generator for the teacher studio (vennmeet.dev/studio). Browser and Worker safe.
export type { LlmClient, LlmFile, LlmMessage, LlmReply, LlmRequest } from "./llm.js";
export { extractJson, extractJsonText, parseJsonLenient, type JsonResult } from "./json.js";
export { EXTRAS, LEVELS, MAX_CHAT_TURNS, MAX_MATERIAL_CHARS, MAX_OWN_SENTENCES, OWN_PER_TAB, briefLines, buildMessage, languageCode, materialsPart, ownSentenceList, type ChatTurn, type Extra, type Level, type LessonBrief, type Material, type NotesLanguage } from "./brief.js";
export { GenerationError, fixRequestText, generateChecked, type Attempt, type Checked, type GenerateOptions, type GenerationErrorKind, type ProgressEvent } from "./generate.js";
export { NEW_NOT_COPIED, chatSystemPrompt, exerciseSystemPrompt, exerciseTask, extraRules, minutesTolerance, planSystemPrompt } from "./prompts.js";
export { COPY_MIN_WORDS, MIN_ITEMS, buildExerciseSet, checkStudioSet, copiedFromMaterials, expectedKinds, normalizeForCompare, partFourWords, studioSetProblems } from "./exerciseSet.js";
export {
  DECK_LABELS,
  LESSON_TEMPLATE,
  PLAN_LIMITS,
  buildLessonDeck,
  fitPlanMinutes,
  lessonDeckName,
  planToDeck,
  planToDeckDraft,
  quotesBalance,
  stepLine,
  tabKey,
  validateLessonPlan,
  withHomeworkLink,
  type LessonPlan,
  type PlanStep,
} from "./lessonDeck.js";
export { lessonOutline, parseStepLine, type LessonOutline, type OutlineStep } from "./outline.js";
export { chatRequest } from "./chat.js";
export { MAX_FIXES, applyFix, lintExerciseSet, reviewExerciseSet, reviewSystemPrompt, setForReview, type ReviewFix, type ReviewResult } from "./review.js";
export { SLIDE_LIMITS, buildExplainDeck, checkExplainDeck, explainSystemPrompt, richRuns, type ExplainDeck, type ExplainSlide, type SlideInfo } from "./explainSlides.js";
