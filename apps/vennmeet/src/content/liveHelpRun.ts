import type { Deck } from "@vennmeet/shared";
import { AI_KEY, JOB_AD_KEY, LIVE_HELP_PORT, type AiStatus, type AnswerMessage, type AskMessage } from "../aiProtocol";
import { LIVE_HELP as T } from "../copy";
import { startCaptionsReader, type CaptionsReader } from "./captions";
import { postToChat } from "./chatPoster";
import { DECKS_KEY } from "./deckSource";
import { buildLiveHelpPrompt, canSuggest, DISCLOSURE_LINE, parseCues, readyTurn, storiesText, Transcript, turnKey, type CaptionBlock, type LiveHelpMode } from "./liveHelp";
import { mountLiveHelpPanel, type LiveHelpPanelHandle } from "./liveHelpPanel";
import { disclosureFor, initialState, isDisclosed, isRepeatTurn, mayAsk, viewOf, type LiveHelpState } from "./liveHelpState";

// Live help in this Meet call: captions in, cues out. The AI is never called from here: each question goes to the
// service worker over its own port (it holds the key), and the answer streams back. Before every question:
// mayAsk() → canSuggest(mode, disclosed). In a real interview that means the disclosure line is in the chat.

const TICK_MS = 400;
const POS_KEY = "venn.liveHelpPos";
const STORIES_TEMPLATE = "interview-stories";

/** The line went into this tab's chat already (an earlier start): don't post it twice. */
let disclosedInThisTab: "posted" | "confirmed" | null = null;

export interface LiveHelpDeps {
  /** The private layer's shadow root: the panel lives beside the notes and obeys the same share hiding. */
  root: ShadowRoot;
  sharing: boolean;
  /** Recomputed on every tick: practice only while the VennMeet interview room has the coach in it. */
  mode: () => LiveHelpMode;
  onStop: () => void;
}

export interface LiveHelpHandle {
  mode(): LiveHelpMode;
  setSharing(sharing: boolean): void;
  stop(): void;
}

export async function aiStatus(): Promise<AiStatus> {
  try {
    const r = (await chrome.runtime.sendMessage({ type: "venn.ai.status" })) as AiStatus | undefined;
    return r ?? { connected: false };
  } catch {
    return { connected: false };
  }
}

function storyDecks(decks: Record<string, Deck> | undefined): Deck[] {
  return Object.values(decks ?? {}).filter((d) => d.template === STORIES_TEMPLATE && d.visibility === "private");
}

export async function startLiveHelp(deps: LiveHelpDeps): Promise<LiveHelpHandle> {
  const status = await aiStatus();
  const state: LiveHelpState = initialState(deps.mode(), { connected: status.connected, label: status.connected ? status.label : "" });
  if (state.mode === "real" && disclosedInThisTab) state.disclosure = disclosedInThisTab;

  const transcript = new Transcript();
  const answered = new Set<string>();
  /** Caption blocks that were there before the interviewer was told: never a question, never context. */
  const beforeTold = new Set<string>();
  let lastAsked: { id: string; text: string } | null = null;
  let stories = "";
  let jobAd = "";
  let port: chrome.runtime.Port | null = null;
  let stopped = false;

  const panel: LiveHelpPanelHandle = mountLiveHelpPanel(deps.root, {
    onPause: () => {
      state.paused = !state.paused;
      if (state.paused) dropQuestion();
      render();
    },
    onClose: () => stop(),
    onConfirmDisclosed: () => markDisclosed("confirmed"),
    onRetryPost: () => void disclose(),
    onMoved: (pos) => void chrome.storage.local.set({ [POS_KEY]: pos }),
  });
  panel.setSharing(deps.sharing);
  void chrome.storage.local.get(POS_KEY).then((r) => {
    const pos = r[POS_KEY] as { x: number; y: number } | undefined;
    if (pos && typeof pos.x === "number" && typeof pos.y === "number") panel.setPosition(pos);
  });

  function render() {
    if (!stopped) panel.render(viewOf(state));
  }

  // --- stories, job ad, AI connection: read now, and again when they change ---

  async function loadMaterial() {
    const r = await chrome.storage.local.get([DECKS_KEY, JOB_AD_KEY]);
    const decks = storyDecks(r[DECKS_KEY] as Record<string, Deck> | undefined);
    stories = storiesText(decks);
    state.storyDecks = decks.length;
    jobAd = typeof r[JOB_AD_KEY] === "string" ? (r[JOB_AD_KEY] as string) : "";
    render();
  }

  async function refreshAi() {
    const s = await aiStatus();
    state.ai = { connected: s.connected, label: s.connected ? s.label : "" };
    if (s.connected && state.error && !state.streaming) state.error = null;
    render();
  }

  const onStorage = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== "local" || stopped) return;
    if (changes[DECKS_KEY] || changes[JOB_AD_KEY]) void loadMaterial();
    // Only that the connection changed: its value is asked from the service worker, which never sends the key here.
    if (AI_KEY in changes) void refreshAi();
  };
  chrome.storage.onChanged.addListener(onStorage);

  // --- telling the interviewer ---

  function markDisclosed(how: "posted" | "confirmed") {
    // Only what is said from now on: nothing the interviewer said before they were told goes to the AI, not even
    // as context. Read the captions first, so a block on screen but not yet scanned counts as "before" too.
    reader.scanNow();
    for (const b of transcript.recent()) {
      beforeTold.add(b.id);
      answered.add(turnKey(b));
    }
    state.disclosure = how;
    disclosedInThisTab = how;
    render();
  }

  async function disclose() {
    if (stopped || state.mode !== "real" || isDisclosed(state) || state.disclosure === "posting") return;
    state.disclosure = "posting";
    render();
    const r = await postToChat(DISCLOSURE_LINE);
    if (stopped) return;
    if (r.ok) markDisclosed("posted");
    else {
      console.info("[vennmeet] live help: posting the line in the chat didn't work:", r.reason);
      state.disclosure = "manual";
      render();
    }
  }

  // --- asking the AI ---

  function dropQuestion() {
    if (port) {
      const p = port;
      port = null;
      p.disconnect(); // the service worker aborts the request
    }
    state.streaming = false;
  }

  function ask(turn: CaptionBlock) {
    dropQuestion();
    // The gate, once more, right where the question leaves: practice, or a real interview once they were told.
    if (!mayAsk(state) || !canSuggest(state.mode, isDisclosed(state))) return;
    const recent = transcript.recent().filter((b) => !beforeTold.has(b.id));
    const prompt = buildLiveHelpPrompt(turn, recent, stories, jobAd);
    state.question = turn.text;
    state.reply = "";
    state.error = null;
    state.streaming = true;
    render();

    let p: chrome.runtime.Port;
    try {
      p = chrome.runtime.connect({ name: LIVE_HELP_PORT });
    } catch {
      state.streaming = false;
      state.error = T.reloadTab;
      render();
      return;
    }
    port = p;
    p.onMessage.addListener((m: AnswerMessage) => {
      if (port !== p) return;
      if (m.type === "delta") state.reply = m.soFar;
      else if (m.type === "done") {
        state.reply = m.text;
        state.streaming = false;
        if (!parseCues(m.text).cues.length && m.stopped === "length") state.error = T.cutShort;
        if (!parseCues(m.text).cues.length && m.stopped === "refusal") state.error = T.declined;
        port = null;
        p.disconnect();
      } else if (m.type === "error") {
        state.error = m.message;
        state.streaming = false;
        port = null;
        p.disconnect();
      }
      render();
    });
    p.onDisconnect.addListener(() => {
      if (port !== p) return; // we hung up ourselves
      port = null;
      state.streaming = false;
      state.error = T.lostConnection;
      render();
    });
    const msg: AskMessage = { type: "ask", system: prompt.system, user: prompt.user, mode: state.mode, disclosed: isDisclosed(state) };
    p.postMessage(msg);
  }

  function tick() {
    if (stopped) return;
    const mode = deps.mode();
    if (mode !== state.mode) {
      state.mode = mode;
      state.disclosure = disclosureFor(mode, state.disclosure === "not-needed" && disclosedInThisTab ? disclosedInThisTab : state.disclosure);
      if (!canSuggest(mode, isDisclosed(state))) dropQuestion();
      render();
      if (state.disclosure === "needed") void disclose();
    }
    if (!mayAsk(state)) return;
    const turn = readyTurn(transcript, Date.now(), answered);
    if (!turn) return;
    answered.add(turnKey(turn));
    if (beforeTold.has(turn.id) || isRepeatTurn(lastAsked, turn)) return;
    lastAsked = { id: turn.id, text: turn.text };
    ask(turn);
  }

  // --- captions ---

  const reader: CaptionsReader = startCaptionsReader({
    onBlock: (id, speaker, self, text) => transcript.update(id, speaker, self, text, Date.now()),
    onState: (s) => {
      state.captions = s;
      render();
    },
  });

  const timer = setInterval(tick, TICK_MS);

  function stop() {
    if (stopped) return;
    dropQuestion();
    stopped = true;
    clearInterval(timer);
    reader.stop();
    chrome.storage.onChanged.removeListener(onStorage);
    panel.destroy();
    deps.onStop();
  }

  render();
  await loadMaterial();
  void reader.ensureOn();
  if (state.disclosure === "needed") void disclose();

  return {
    mode: () => state.mode,
    setSharing: (sharing) => panel.setSharing(sharing),
    stop,
  };
}
