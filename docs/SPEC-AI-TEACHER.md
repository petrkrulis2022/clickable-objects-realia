# The AI practice teacher: plan and build prompts

Status: **a plan for later**, written 19 December 2026. Nothing here is built yet. Build it after Paddle (paid plans) is live and extension 0.1.2 is in the Chrome Web Store.

Inspiration: bia (cloud.ownbia.com), an assistant that is "someone, not a program", with its own memory. You set it up by talking to it, and you can switch its AI model while it keeps its memory. We want the same idea for one job: **a copy of a real teacher's way of teaching that students can practise with between lessons.**

## The idea

Every VennMeet teacher can switch on a **practice assistant**: "Petr's practice assistant". It knows:
- the teacher's lessons and homework (built in the studio);
- how the teacher explains things, and the mistakes the teacher wants corrected;
- what this particular student struggled with.

The student talks to it on the homework page between lessons, first in text, later by voice. The teacher gets a short note before the next lesson: what the student practised and where they got stuck.

It grows in stages:
1. A text practice partner on the homework page.
2. The teacher's style: their own way of explaining and correcting.
3. The teacher's voice (a voice clone, with the teacher's consent).
4. An avatar: a talking video of the teacher.

Each stage is useful on its own, and each can be stopped there.

## What it is not

- **Not a replacement for the teacher.** It practises what the teacher taught. It never starts new material the teacher hasn't planned, and it says so: "That's one for your next lesson with Petr."
- **Not presented as a human.** It is always labelled as AI, in every view and in every voice or video.
- **Not a recording product.** VennMeet doesn't record lessons on video or audio (see "Recording lessons" below).
- **Not a grader.** It gives practice and feedback. It doesn't give marks, levels or pass/fail. See the legal notes on why that matters.

## The rules

1. **Always AI, always said.** The name says "assistant" ("Petr's practice assistant", never just "Petr"). The first message says it is an AI. A synthetic voice or video carries a visible "AI" label.
2. **The teacher owns their copy.** They switch it on, edit what it knows, pause it and delete it. Deleting removes the profile, the voice and the avatar, at VennMeet and at every provider, and the studio says when it's done.
3. **Students under 18:** a parent agrees before first use. In Czechia, children under 15 can't consent to online services themselves; for simplicity, ask a parent for everyone under 18. The teacher confirms the agreement in the studio; nothing starts without it.
4. **Grounded in the teacher's material.** It uses the teacher's lessons, homework sets and style notes. It doesn't invent rules or exercises outside them, and it never copies coursebook text (the same rule as the studio).
5. **Minimal data about students.** What's kept: the student's first name, and short practice notes ("mixed up have seen / saw three times"). Practice chats themselves are not kept after the session, except the summary the teacher sees.
6. **The same AI choice as the studio.** VennMeet AI (our Claude, with an allowance) or the teacher's own provider (`@vennmeet/ai`). The teacher's own key never reaches VennMeet.
7. **No banned words** anywhere (cheat, hidden, stealth, undetectable, secret, ghost, and their Czech equivalents). `scripts/check-forbidden-words.mjs` already covers the studio and prompts.

## What already exists to build on

| Piece | Where | Use here |
|---|---|---|
| Homework player, public link per set | `apps/exercise-player`, `site/x/`, `GET /ex/<id>` | The practice assistant lives on this page |
| Exercise format and answer checking | `packages/vennmeet-exercises` | What the student practised, what the right answers are |
| Lesson builder (sets and teacher decks with Czech narratives) | `packages/lesson-gen`, `apps/vennmeet-studio` | The teacher's explanations, already in their words |
| Teacher's lessons on the server | `apps/realia-relay-cf/src/studioLessons.ts` (R2 `studio/lessons/`) | What this week's lesson was |
| VennMeet AI with a monthly allowance | `apps/realia-relay-cf/src/studioAi.ts` (`POST /studio/ai`, Claude Haiku) | The default brain |
| Six AI providers from the browser | `packages/vennmeet-ai` | The teacher's own brain |
| Meet caption reader | `apps/vennmeet/src/content/captions.ts` | Optional lesson transcripts (stage 2b) |
| ElevenLabs text-to-speech | `apps/meeting-assist/src/audio.ts` | Voice (stage 3) |

## Stage 1: the practice partner (text)

**The student sees:** on a homework link (`vennmeet.dev/x/<id>`), under the exercises, a chat box headed "Practise with Petr's practice assistant (AI)". The assistant opens with something like: "Hi Arwa! I'm an AI assistant that helps you practise what you did with Petr: present perfect and past simple. Shall we start?" It then:
- asks questions that need the target grammar;
- corrects gently, one mistake at a time, the way the teacher's notes say;
- uses the set's sentences as models, without giving away the answers to the exercises above;
- stops after about 15 minutes or 30 turns: "Great work. Tell Petr about it in your next lesson!"

**The teacher sees:** in the studio, on each homework set:
- a switch, "Practice assistant on this link";
- the parent-agreement tick for the student;
- after each session, a three-line note, e.g. "Practised 12 min. Good: ever/never questions. Still mixes 'I have seen it yesterday' (3×). Suggest: tab 1 again."

**How it works:**
- The prompt is built from the exercise set (rule, items, tags, answers), the teacher's lesson deck (narratives, typical mistakes) and the stage 2 style profile when there is one.
- **Brain:** VennMeet AI through the relay by default, so the teacher's allowance is charged and the student needs no key. A teacher with their own provider and a separate budget is a later option; the student's browser must never hold the teacher's key, so "own key" practice would need the key on the server, which breaks rule 6. Decide then.
- **Abuse limits:** sessions per link per day, turns per session, the teacher's monthly allowance, and a refusal to go off topic ("Let's keep to English practice").
- **Cost:** with Claude Haiku ($0.10 / $0.50 per million tokens), a 30-turn session with the lesson in the context is roughly 100K input and 10K output tokens: about **$0.015**. Prompt caching (the lesson part is the same every turn) cuts it further. Raise the allowance for teachers who use it.

**Data kept:** the session summary (for the teacher, deleted with the set), and a usage counter. The chat itself is gone when the session ends.

Acceptance:
- a link without the switch on shows no chat;
- a link with it on and no parent tick (for a student marked under 18) shows "Ask your teacher to switch this on" and makes no AI request;
- every assistant view shows the AI label;
- the R2 bucket holds no chat text after a session, only the summary and the usage counter (a test, like `studio.test.ts`'s privacy test);
- the teacher sees the summary in the studio;
- off-topic requests are declined;
- the monthly allowance stops sessions cleanly with a message for the student.

## Stage 2: the teacher's style

**What it learns:** a **teacher profile**, a page of plain text the teacher can read and edit in the studio:
- how they greet and encourage;
- how they correct (e.g. "repeat the correct sentence, don't explain unless asked");
- favourite explanations ("timeline: dot = past simple, arrow = present perfect");
- what they never do;
- per-student notes.

**How it's built (no model training):**
- **2a. By talking.** In the studio, "Teach your assistant": the teacher answers questions ("How do you correct a mistake? Show me with an example.") and the AI writes the profile from the answers. This is bia's "set up by talking".
- **2b. From the teacher's lessons (optional, later).** With the teacher's consent, the extension can keep **only the teacher's own lines** from Meet's captions (the caption reader already separates speakers). They're kept for one lesson, then turned into profile notes and deleted. The student's words are never kept. This is off by default and switched on per lesson. It needs a privacy page update and the student's (or a parent's) agreement, because the lesson is still being listened to.
- The profile is versioned. The teacher sees what changed and can undo it.

Acceptance:
- the profile is readable and editable as text;
- the assistant's corrections follow it (a test with a fake model checks that it is in the prompt);
- deleting the profile removes every version;
- 2b keeps no student words, verified by checking every place data can go (storage, the network, logs), as in the privacy rule for VennMeet tests.

## Stage 3: the teacher's voice

- The teacher records a consent statement and samples. Professional voice cloning services verify the speaker; ElevenLabs is the first candidate, since Realia already uses it.
- The voice speaks the assistant's replies on the homework page, labelled "AI voice of Petr".
- The student can talk back. Speech to text could use the provider's or the browser's recognition; decide when building.
- **Cost:** to be priced before building. Voice costs much more than text, so it is probably a higher plan, or a monthly number of minutes.
- The voice is deleted with the profile and at the provider. Keep the provider's deletion confirmation.

Acceptance:
- no voice without the recorded consent;
- the "AI voice" label is always visible while audio plays;
- deleting removes the voice at the provider (checked via its API);
- the voice is never used outside the teacher's own links.

## Stage 4: the avatar

- A real-time talking video of the teacher from a short recording. Candidates to evaluate: HeyGen, Tavus, and whatever is current then. Check price per minute, latency, EU data handling and deletion.
- It is the same assistant as stages 1–3, only with a face, and always labelled AI on screen.
- Only after stages 1–3 have real users and a teacher asks for it.

## Recording lessons (decided for now: no)

VennMeet records nothing today, and the privacy page says so. Meet itself can record on paid Google Workspace plans. Recording video or audio in VennMeet would need:
- everyone's consent each time (parents for children);
- a new Chrome permission for capturing the tab, with a bigger install warning for every student and a new store review;
- storage and rules for recordings of minors.

Not worth it. The only recording-like feature planned is stage 2b: the teacher's own caption lines, opt-in, kept briefly.

## Legal and privacy checklist (before stage 1 goes live)

- [ ] **EU AI Act, transparency.** People must be told when they're talking to an AI, and synthetic voice and video must be marked. Rule 1 covers this; confirm the current wording and dates with a lawyer.
- [ ] **EU AI Act, education.** AI that *evaluates learning outcomes* or steers someone's learning may count as **high-risk** (Annex III, education), with heavy obligations. Keep the assistant to practice and feedback: no marks, no levels, no decisions. Get a legal opinion on whether the teacher's summary note ("still mixes have seen / saw") stays on the safe side.
- [ ] **GDPR, children.** Parental agreement for under-18s (rule 3), data minimisation (rule 5), and a privacy page section on the practice assistant, voice and avatar.
- [ ] **Teacher's likeness.** A written agreement covering voice and image: what it's used for, where, and deletion on request or when they leave.
- [ ] **Processors.** Anthropic (VennMeet AI), the voice provider and the avatar provider listed in the privacy page's "Who handles it", each with their terms.
- [ ] **Store listing and website.** Describe it plainly, with the AI label in screenshots.

## Pricing idea

- **€12 plan (today):** the tools, the studio, homework links.
- **A "practice assistant" plan:** stage 1 and 2 for that teacher's students, with a bigger AI allowance. Something like €19–25; test with pilot teachers first.
- **Voice or avatar:** an add-on priced on real minutes, once the providers' costs are known.

## Open questions

1. Can a student use the practice assistant without a homework set, e.g. free conversation on the lesson topic? Start with sets only.
2. Should parents get the teacher's summary too?
3. Should a school have one shared assistant for several teachers? Not for now: one teacher, one assistant.
4. Should the assistant speak Czech to explain? Follow the teacher's profile; default to English with a Czech word when the student is stuck, the same way the teacher sheets are written.

## Build prompts for Claude Code (stage 1 and 2a)

Build into the existing monorepo. Read this file in full first; "The rules" are requirements. One prompt at a time, with tests; commit after each when the owner asks.

### 1. The practice session API

Add `POST /studio/practice/<setId>` (student side, no teacher key) and the teacher switches to apps/realia-relay-cf.
- **Teacher switches:** `PUT /studio/exercises/<id>/practice {on, studentName, under18, parentAgreed}` (owner only, Bearer key).
- **The session:** the relay builds the system prompt from the set, the teacher's linked lesson deck (when there is one) and the teacher profile. It calls Claude Haiku the way `studioAi.ts` does, charges the **teacher's** allowance, and streams SSE.
- **Limits:** turns per session, sessions per link per day, the allowance, and the request size.
- **At the end of a session:** the relay asks the model for a three-line summary and stores it under the set (`ex/<id>/practice/<date>.json`). Nothing else is kept.

Acceptance: the stage 1 checks for the server side, including the R2 privacy test (only the summary and the usage counter after a session), and refusal when the switch is off or parental agreement is missing.

### 2. The chat on the homework page

In apps/exercise-player:
- a chat panel under the tabs, shown only when the set's practice switch is on (`GET /ex/<id>` gains `practice: {on, assistantName}`);
- the AI label in the header and the first message;
- streaming replies, and a session end at the turn limit;
- works on phones, Czech and English UI strings, no storage of the chat in the browser after the tab closes.

Acceptance: a headless phone test of a full session against a faked relay; label always visible; nothing in localStorage or IndexedDB.

### 3. The teacher's side in the studio

In apps/vennmeet-studio, on each homework set:
- the switch;
- the student's name, an "under 18" tick, and "a parent has agreed" (required when under 18);
- the list of session summaries, with delete.

Acceptance: the switch can't be turned on for an under-18 student without the parent tick; the summaries are shown and can be deleted; a smoke test like `studio-smoke.js`.

### 4. Teach your assistant (stage 2a)

In the studio, a "Your assistant" screen:
- a short guided chat with questions about how the teacher teaches and corrects;
- then the AI writes the profile as plain text;
- the teacher edits and saves it: `PUT /studio/profile`, versioned in R2, delete removes all versions.

The practice prompt (prompt 1) includes the profile. Acceptance: the stage 2 checks for 2a.
