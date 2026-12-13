import "./style.css";
import { C } from "./copy";
import { lang, startLang } from "./i18n";
import { go, mount, register } from "./nav";
import { relayBase } from "./relay";
import { aiScreen } from "./screens/aiSettings";
import { importScreen } from "./screens/importScreen";
import { lessonsScreen } from "./screens/lessons";
import { newLessonScreen } from "./screens/newLesson";
import { reviewScreen } from "./screens/review";
import { signIn, signInScreen } from "./screens/signin";
import { state } from "./state";
import { store } from "./store";

// The teacher studio: vennmeet.dev/studio/. One page; every screen is drawn here, text only.

startLang();
state.relayBase = relayBase(location);
state.brief.notesLanguage = lang();

register("signin", signInScreen);
register("new", newLessonScreen);
register("review", reviewScreen);
register("lessons", lessonsScreen);
register("ai", aiScreen);
register("import", importScreen);
mount(document.getElementById("app")!);

// A key saved on an earlier visit is checked again; one the relay no longer knows is forgotten.
const saved = store.get("vm-studio-key");
if (saved) {
  void signIn(saved).then((problem) => {
    if (problem === C.keyUnknown) store.remove("vm-studio-key");
    void go(problem ? "signin" : "new");
  });
} else {
  void go("signin");
}
