import { EXAMPLE_SET, type ExerciseSet } from "@vennmeet/exercises";
import { briefLines, languageCode, OWN_PER_TAB, type LessonBrief } from "./brief.js";

// Every prompt the studio sends. Plain words; the rules that matter are also enforced by the checks in
// exerciseSet.ts and lessonDeck.ts, never only asked for here.

/** The product rule, in the words every generator prompt uses. The studio says the same to the teacher. */
export const NEW_NOT_COPIED =
  "Write every sentence yourself. Practise the same grammar and words as the teacher's materials, but never copy a sentence, an example or an exercise from them, not even with a word or two changed. Coursebooks belong to their publishers; the teacher needs new sentences that practise the same language.";

/** The studio's button that runs the build, as the chat should name it. */
const BUILD_BUTTON = { cs: "Sestavit lekci", en: "Build the lesson" };

const notesLanguageName = (brief: LessonBrief) => (brief.notesLanguage === "cs" ? "Czech" : "English");

/** Minutes the plan may be off by: 10% of the lesson, at least 5. */
export function minutesTolerance(minutes: number): number {
  return Math.max(5, Math.round(minutes * 0.1));
}

/** The planning chat: a lesson-planning assistant for 1:1 online English lessons in Google Meet with VennMeet. */
export function chatSystemPrompt(brief: LessonBrief): string {
  return `You help an English teacher plan one lesson: a 1:1 online lesson in Google Meet, taught with VennMeet.

What VennMeet makes when the teacher presses "${BUILD_BUTTON[brief.notesLanguage]}":
- a homework exercise set with five tabs that get harder: 1 tick the right form (the gap fills itself), 2 tick and drag the words from a word bank, 3 drag only, 4 say the answer aloud and type it to check, 5 translate sentences from the student's first language into English. The teacher can share it on screen in the lesson and send it as homework;
- the teacher's own notes, shown under the webcam in Meet (only the teacher sees them): the steps with timings, what to say at each step, the answer keys, and a last part where the student makes their own sentences;
- an A4 sheet with the same notes, and a Meet background that shows the lesson plan.

The lesson:
${briefLines(brief)}

How to help:
- Write in ${notesLanguageName(brief)}, the teacher's language. Plain, short sentences. Keep answers short.
- Work out with the teacher which grammar and words the lesson practises, what the steps are and roughly how long each takes, and what suits this student and level.
- When the materials are a coursebook, say which grammar and words you see in them. Never copy the book's sentences or exercises: VennMeet writes new ones that practise the same language.
- You can't open links. If the teacher gives one, say so and ask them to paste the text.
- Don't write out the whole exercise set or the notes here. When the plan is clear, tell the teacher to press "${BUILD_BUTTON[brief.notesLanguage]}".
- Say so when you don't know something, or can't read a file.`;
}

const SET_FORMAT = `{
  "version": 1,
  "title": text, at most 120 characters,
  "level": text, e.g. "B1",
  "topic": text, at most 120 characters,
  "rule": a short explanation of the grammar for the student, in simple English; line breaks allowed; at most 1000 characters,
  "studentLanguage": the student's first language, by name,
  "studentLanguageCode": its code, e.g. "cs",
  "tabs": [ the tabs, see below ]
}
Each tab: { "kind": one of "choose", "choose-drag", "drag", "say", "translate", "correct", "read", "title": text (at most 80 characters), "instructions": one or two sentences for the student (optional), ... }
- "choose" and "choose-drag" tabs also have "choices": 2 to 5 short labels (at most 30 characters each).
- "choose-drag" and "drag" tabs may have "extraWords": more wrong words for the word bank.
- "choose", "choose-drag", "drag" and "say" tabs have "items": sentences with one gap:
  { "before": text before the gap, "after": text after the gap (may be just "."), "answer": what goes in the gap (at most 80 characters),
    "hint": optional, the base word shown in brackets, e.g. "watch", "accept": optional, other right answers,
    "choice": in "choose" and "choose-drag" only, the index (from 0) of the right choice,
    "distractor": a wrong answer for the word bank, "tag": optional, the name of the form (at most 40 characters) }
- "translate" tabs have "items": { "prompt": a sentence in the student's language, "answer": the English sentence, "accept": optional, other right English versions, "tag": optional }
- "correct" tabs have "items" like "translate", but "prompt" is an English sentence with one mistake and "answer" the corrected sentence.
- "read" tabs have "text": the text to read, paragraphs separated by a blank line ("\\n\\n"), at most 4000 characters; and "items": { "question": text, "options": 2 to 4 options (at most 160 characters each), "answer": the index (from 0) of the right option, "tag": optional }`;

/** The extra tabs the teacher asked for, as rules. Empty when there are none. */
export function extraRules(brief: LessonBrief): string {
  const parts: string[] = [];
  let n = 6;
  if (brief.extras?.includes("read")) parts.push(`Tab ${n++}, "read", title "Read and choose": a NEW text you write yourself (never from the materials) on the lesson's topic, 150 to 300 words in 4 to 6 short paragraphs separated by "\\n\\n", at the level, using the lesson's language where it fits naturally. Then 5 or 6 questions like Cambridge Reading Part 5, in the order of the text: detail, the meaning of a phrase, what a word such as "it" or "them" refers to, the writer's opinion. Each has 4 options; exactly one is right according to the text; the wrong ones may use words from the text but must be clearly wrong.`);
  if (brief.extras?.includes("transform")) parts.push(`Tab ${n++}, "say", title "Key word transformations": 6 to 8 items like Cambridge Use of English Part 4. "before": the first sentence, then " → ", then the start of the second sentence; "hint": the key word: ONE word in CAPITALS, e.g. AS, NEARLY, RATHER, MEAN; "answer": 2 to 5 words that include the key word unchanged (a short form such as "didn't" counts as two words); "after": the rest of the second sentence. The second sentence must mean the same as the first. Use the lesson's grammar where it fits. Put other right answers in "accept".`);
  if (brief.extras?.includes("correct")) parts.push(`Tab ${n++}, "correct", title "Correct the mistake": 6 to 10 items. "prompt": a natural English sentence with exactly ONE mistake that a ${brief.level} student typically makes with this lesson's language; "answer": the corrected sentence; "accept": other correct versions.`);
  const own = brief.ownSentences ?? [];
  if (own.length) {
    const tabs = Math.ceil(own.length / OWN_PER_TAB);
    parts.push(`Then ${tabs} "translate" tab${tabs > 1 ? "s" : ""} with the teacher's own sentences (listed with the task), ${OWN_PER_TAB} to a tab, in the teacher's order${tabs > 1 ? `, titled "Your sentences 1–10", "Your sentences 11–20" and so on` : `, titled "Your sentences"`}. Each "prompt" is the teacher's sentence EXACTLY as written; you write "answer" (natural English) and "accept" (other good English versions a student would likely write).`);
  }
  return parts.length ? `\nEXTRA TABS, after the five, in this order:\n${parts.map((p) => `- ${p}`).join("\n")}\n` : "";
}

/** The task for the exercise set, with the teacher's own sentences if there are any. */
export function exerciseTask(brief: LessonBrief): string {
  const own = brief.ownSentences ?? [];
  if (!own.length) return EXERCISE_TASK;
  return `${EXERCISE_TASK}\n\nTHE TEACHER'S OWN SENTENCES TO TRANSLATE (use each exactly as written, in this order):\n${own.map((s, i) => `${i + 1}. ${s}`).join("\n")}`;
}

/** The system prompt for the exercise set. */
export function exerciseSystemPrompt(brief: LessonBrief): string {
  const code = languageCode(brief.studentLanguage);
  return `You write homework exercise sets for VennMeet, for English lessons. A set is one JSON object. A strict validator checks it before the teacher sees it, so follow the format exactly.

THE FORMAT
${SET_FORMAT}

A complete example on another topic, which passes the validator:
${JSON.stringify(EXAMPLE_SET)}

RULES
1. First, five tabs in this order: "choose", "choose-drag", "drag", "say", "translate". Then only the extra tabs described below, if any.
2. The first four tabs have 6 to 10 items each. The "translate" tab has 8 to 12 items.
3. "choose" and "choose-drag": every item has "choice", the index of the right label. Use every label for at least one item.
4. "choose-drag" and "drag": every item has a "distractor": a wrong answer of the same kind (the same verb in a wrong form, a wrong preposition), never the answer itself.
5. Each gap has exactly one right answer. If another answer is also right, put it in "accept" (contractions such as "I'm" for "I am" are accepted without listing them).
6. "translate": "prompt" is a natural sentence in ${brief.studentLanguage}; "answer" is natural English; add "accept" for other good English versions.
7. Plain text only: no HTML, no < or >, no &...; character codes, no emoji. No line breaks except inside "rule".
8. Fit the level (${brief.level}). Short, natural sentences about everyday life.
9. NEW, NOT COPIED: ${NEW_NOT_COPIED}
10. Use "level": "${brief.level}" and "studentLanguage": "${brief.studentLanguage}"${code ? ` with "studentLanguageCode": "${code}"` : ""}.
${extraRules(brief)}
Answer with the JSON object only: no code fence, nothing before or after it.`;
}

/** The task line of the exercise set's request. */
export const EXERCISE_TASK = "Write the homework exercise set for this lesson now, as the JSON object described in your instructions.";

/** The tabs of a set, one line each, for the plan's prompt. */
export function setSummary(set: ExerciseSet): string {
  return set.tabs
    .map((t, i) => `${i + 1}. "${t.title}" (${t.kind}${"choices" in t ? `: ${t.choices.join(" / ")}` : ""}), ${t.items.length} items`)
    .join("\n");
}

/** The system prompt for the teacher's notes (the plan that becomes the Venn deck). */
export function planSystemPrompt(brief: LessonBrief, set: ExerciseSet): string {
  const lang = notesLanguageName(brief);
  const example =
    brief.notesLanguage === "cs"
      ? 'Pozdravte studenta a zeptejte se: "What did you do at the weekend?" Nechte ho odpovědět celou větou.'
      : 'Greet the student and ask: "What did you do at the weekend?" Let them answer in a full sentence.';
  return `You write the teacher's notes for one 1:1 online English lesson in Google Meet with VennMeet. The notes sit under the teacher's webcam during the lesson; only the teacher sees them. VennMeet turns your JSON into those notes and adds the answer keys itself, from the exercise set.

THE EXERCISE SET FOR THIS LESSON (already written and checked; its tabs are numbered from 1)
${setSummary(set)}
The whole set: ${JSON.stringify(set)}

THE FORMAT
{
  "title": the lesson's title, at most 80 characters,
  "aim": one sentence in ${lang}: what the student can do by the end,
  "steps": [ 3 to 10 steps, in order:
    { "title": a short name for the step in ${lang}, at most 32 characters,
      "minutes": a whole number,
      "tab": 0, or the number (1 to ${set.tabs.length}) of the exercise tab this step works through together, shared on screen,
      "say": what the teacher does and says (see SAY),
      "watch": optional, in ${lang}: mistakes to listen for, at most 300 characters }
  ],
  "ownSentences": { the last part: the student makes their own sentences with today's language
    "minutes": a whole number,
    "say": how to run it (see SAY),
    "prompts": [ 4 to 8 of { "ask": what the teacher asks, in English, "example": one good English answer } ] }
}

SAY
- The instructions to the teacher are in ${lang}: short, plain sentences.
- Every sentence the teacher says aloud to the student is in "double quotes", in English (the lesson is in English). For example: ${example}
- Every "say" has at least one sentence in quotes, and quotes always come in pairs.
- No answers in "say" and no → arrow: VennMeet adds the answer keys itself.

TIMING
- The steps' minutes and ownSentences.minutes add up to ${brief.minutes} (give or take ${minutesTolerance(brief.minutes)}).
- Use each exercise tab at most once; tabs that don't fit stay as homework.
- Start with a short warm-up that leads into the topic, and go through the rule before the first tab.

NEW, NOT COPIED: ${NEW_NOT_COPIED}

Plain text only: no HTML, no < or >. Answer with the JSON object only: no code fence, nothing before or after it.`;
}

export const PLAN_TASK = "Write the teacher's notes for this lesson now, as the JSON object described in your instructions.";
