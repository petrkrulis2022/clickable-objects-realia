import type { LessonPack } from "@realia/shared";
import { getLessonLink, getSelectedPackId, setSelectedPackId } from "../realia/pack";
import { LOCAL_SERVICES } from "../buildFlags";
import { relayReady, relayUploadKey } from "../realia/relayConfig";
import { assistStatus, fetchPack, fetchPlan, listPacks, type DraftLesson, type LessonBrief } from "./api";
import { renderServiceError } from "./errors";
import { newPastePackId } from "./pasteDoor";
import { mountApprovalScreen, type Review } from "./approvalScreen";
import { mountLessonForm } from "./lessonForm";
import { renderMarkdown } from "./markdown";

// The options page: which lesson the next room plays, and the one
// place lessons are prepared — form, then the approval screen.

function h<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

let audioAvailable = false;

async function renderStatus(el: HTMLElement) {
  if (!LOCAL_SERVICES) {
    // The store build: no lesson service to report on. Say what saving needs before anyone prepares a lesson.
    await relayReady;
    el.replaceChildren();
    if (!relayUploadKey()) {
      el.appendChild(h("p", "co-note", "Saving a lesson you prepare needs your own upload key (VennMeet popup → Advanced). During the pilot, write to contact@vennmeet.dev for your own key. The built-in lessons need nothing."));
    }
    return;
  }
  try {
    const s = await assistStatus();
    audioAvailable = s.elevenLabs;
    el.replaceChildren();
    if (!s.anthropic) el.appendChild(h("p", "co-note co-warn", "ANTHROPIC_API_KEY isn't set on meeting-assist, so lessons can't be drafted yet. Set it in the terminal that runs the service, then restart it."));
    if (!s.elevenLabs) el.appendChild(h("p", "co-note", "No ELEVENLABS_API_KEY on meeting-assist: new words will be silent (marked 🔇) until one is set."));
  } catch {
    audioAvailable = false;
    el.replaceChildren(h("p", "co-note co-warn", "meeting-assist isn't running (pnpm dev:meeting-assist), so lessons can't be drafted. Choosing a lesson below still works."));
  }
}

/** Opens a lesson in the editor: a saved one to edit in place, a built-in one as her own copy. */
type OnEdit = (pack: LessonPack, asCopy: boolean) => void;

async function renderLessons(el: HTMLElement, onEdit: OnEdit) {
  el.replaceChildren(h("h2", "", "My lessons — and the one the next room plays"));
  let packs: { id: string; title: string; custom: boolean }[];
  try {
    packs = (await listPacks()).packs;
  } catch {
    el.appendChild(h("p", "co-note co-warn", "Couldn't reach the VennMeet server, so the lessons can't be listed. Try again in a moment."));
    return;
  }
  const selected = await getSelectedPackId();
  const list = h("ul", "co-lessons");
  for (const p of packs.sort((a, b) => Number(b.custom) - Number(a.custom) || b.id.localeCompare(a.id))) {
    const li = h("li", p.id === selected ? "co-lesson co-selected" : "co-lesson");
    li.append(h("span", "co-lesson-title", p.title), h("span", "co-lesson-tag", p.custom ? "prepared" : "built in"));
    if (p.id === selected) li.appendChild(h("span", "co-lesson-current", "next room plays this"));
    else {
      const use = h("button", "co-draft-btn co-small", "Use this lesson");
      use.addEventListener("click", async () => {
        await setSelectedPackId(p.id);
        await renderLessons(el, onEdit);
      });
      li.appendChild(use);
    }
    // Editing needs the lesson's link, which this browser has once it saved or played the lesson.
    if (await getLessonLink(p.id)) {
      const edit = h("button", "co-draft-btn co-small", p.custom ? "Edit" : "Edit a copy");
      edit.addEventListener("click", async () => {
        try {
          onEdit(await fetchPack(p.id), !p.custom);
        } catch (err) {
          li.after(renderServiceError("Couldn't open that lesson", err));
        }
      });
      li.appendChild(edit);
    }
    if (p.custom) {
      const view = h("button", "co-draft-btn co-small", "Plan");
      view.addEventListener("click", async () => {
        const plan = await fetchPlan(p.id);
        const box = h("div", "co-plan-view");
        box.appendChild(plan ? renderMarkdown(plan) : h("p", "", "No plan was saved with this lesson."));
        li.after(box);
        view.disabled = true;
      });
      li.appendChild(view);
    }
    list.appendChild(li);
  }
  el.append(list, h("p", "co-draft-hint", "A room plays the lesson that was selected when it was created. To switch lessons, create a new room code in the popup."));
}

function main() {
  const root = document.getElementById("app");
  if (!root) return;
  const statusEl = h("div", "co-status");
  const lessonsEl = h("section", "co-lessons-section");
  const work = h("section", "co-work");
  root.replaceChildren(statusEl, lessonsEl, work);

  function showForm() {
    lessonsEl.hidden = false;
    void mountLessonForm(work, {
      onDraft: (draft: DraftLesson, brief: LessonBrief) => showApproval({ origin: "generated", draft, brief }),
      onPaste: (paste, packId, translationLang) => showApproval({ origin: "pasted", paste, packId, translationLang }),
      onLessonPlan: (draft) => showApproval({ origin: "lesson-plan", pack: draft.pack, unchecked: draft.unchecked }),
      onLessonFile: (pack) => showApproval({ origin: "lesson-file", pack }),
    });
  }

  /** The one review screen, for every door. */
  function showApproval(review: Review) {
    lessonsEl.hidden = true; // one screen: the review, nothing else
    mountApprovalScreen(work, review, audioAvailable, {
      onDiscard: showForm,
      onApproved: ({ pack, voiced, silent, reason }) => {
        lessonsEl.hidden = false;
        void renderLessons(lessonsEl, editLesson);
        work.replaceChildren(
          h("h2", "", "Saved"),
          h("p", "", `“${pack.title}” is the lesson the next room will play.`),
          ...(voiced ? [h("p", "co-note", `${voiced} word(s) recorded with ElevenLabs.`)] : []),
          ...(silent ? [h("p", "co-note co-warn", `${silent} word(s) are silent and marked 🔇. ${reason ?? ""}`)] : []),
          h("p", "co-draft-hint", "Create a room code in the popup, then open the Meet call."),
        );
        const again = h("button", "co-draft-btn", "Prepare another lesson");
        again.addEventListener("click", showForm);
        work.appendChild(again);
      },
    });
    window.scrollTo(0, 0);
  }

  function editLesson(pack: LessonPack, asCopy: boolean) {
    if (asCopy) showApproval({ origin: "lesson-file", pack: { ...structuredClone(pack), id: newPastePackId(), title: `${pack.title} (my copy)` } });
    else showApproval({ origin: "saved", pack });
  }

  void renderStatus(statusEl);
  void renderLessons(lessonsEl, editLesson);
  showForm();
}

main();
