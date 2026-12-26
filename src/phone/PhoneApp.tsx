import { createTheme, localStorageColorSchemeManager, MantineProvider } from "@mantine/core";
import { getDefaultStore } from "jotai";
import { createRoot } from "react-dom/client";

import "@fontsource-variable/jost";
import "@/styles/club.css";
import "@/styles/chessgroundBaseOverride.css";
import "@/styles/chessgroundColorsOverride.css";
import "@mantine/charts/styles.css";
import "@mantine/core/styles.css";
import "@/styles/global.css";

import CoachPage from "@/components/coach/CoachPage";
import { type LessonPrefs, lessonPrefsAtom } from "@/components/coach/lesson/settings";
import { enginesAtom } from "@/state/atoms";
import { clubTheme } from "@/styles/club";

const theme = createTheme({ ...clubTheme, primaryColor: "brass" });
const colorSchemeManager = localStorageColorSchemeManager({ key: "mantine-color-scheme" });

export function mount(el: HTMLElement, onPrefs: (p: LessonPrefs) => void) {
  const jotai = getDefaultStore();
  // The drills ask for the engine without waiting, so have the list loaded from the start.
  jotai.sub(enginesAtom, () => {});
  let first = true;
  jotai.sub(lessonPrefsAtom, () => {
    // The first change is the atom reading what was saved.
    if (!first) onPrefs(jotai.get(lessonPrefsAtom));
    first = false;
  });
  createRoot(el).render(
    <MantineProvider theme={theme} colorSchemeManager={colorSchemeManager} forceColorScheme="dark">
      <CoachPage />
    </MantineProvider>,
  );
}
