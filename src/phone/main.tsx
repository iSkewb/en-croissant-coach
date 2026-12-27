// Entry point of the phone version.
import "./safeStorage";
import "./styles";
import { claudeRemote, store } from "./store";

const PREFS = "coach-lesson-prefs";
/** A slow connection should not keep you from training: later data is merged in quietly. */
const WAIT_MS = 6000;

async function start() {
  await store.open();
  const connected = claudeRemote()
    .catch(() => null)
    .then((remote) => store.connect(remote));
  await Promise.race([connected, new Promise((r) => setTimeout(r, WAIT_MS))]);

  // Lesson settings live in localStorage, which other devices can't see: carry them along.
  const saved = store.get<{ prefs: string }>("settings", PREFS)?.prefs;
  if (saved) localStorage.setItem(PREFS, saved);

  // Loaded after that, because the screens read their settings when they load.
  const { mount } = await import("./PhoneApp");
  mount(document.getElementById("app")!, (prefs) => {
    void store.put("settings", PREFS, { prefs: JSON.stringify(prefs) });
  });
}

void start().catch((e) => {
  const el = document.getElementById("loading");
  if (el) el.textContent = `Coach could not start: ${e instanceof Error ? e.message : e}`;
});
