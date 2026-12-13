import type { Template } from "@vennmeet/shared";
import oneToOne from "./one-to-one.json";
import clientMeeting from "./client-meeting.json";
import salesCall from "./sales-call.json";
import negotiation from "./negotiation.json";
import projectCheckIn from "./project-check-in.json";
import secondLanguageMeeting from "./second-language-meeting.json";
import difficultConversation from "./difficult-conversation.json";
import blank from "./blank.json";
import lessonPlan from "./lesson-plan.json";
import interviewStories from "./interview-stories.json";
import interviewChecklist from "./interview-checklist.json";

// All eight meeting templates from docs/SPEC-VENNMEET.md, "Templates".
export const TEMPLATES: Template[] = [
  oneToOne,
  clientMeeting,
  salesCall,
  negotiation,
  projectCheckIn,
  secondLanguageMeeting,
  difficultConversation,
  blank,
] as Template[];

/** For a Lesson: the teacher's own plan, beside the shared Realia layer. */
export const LESSON_TEMPLATES: Template[] = [lessonPlan] as Template[];
/**
 * For an Interview: your stories, which fade round by round when you practise on your own (src/content/fade.ts),
 * and the checklist of what to do before, on the day, during and after.
 */
export const INTERVIEW_TEMPLATES: Template[] = [interviewStories, interviewChecklist] as Template[];
/** Every template, for the deck editor. */
export const ALL_TEMPLATES: Template[] = [...LESSON_TEMPLATES, ...TEMPLATES, ...INTERVIEW_TEMPLATES];
