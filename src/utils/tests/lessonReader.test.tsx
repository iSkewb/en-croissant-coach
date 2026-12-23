import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/state/atoms", async () => {
  const { atom } = await import("jotai");
  return { selectedPuzzleDbAtom: atom(null), enginesAtom: atom([]) };
});
vi.mock("@/utils/puzzles", () => ({ getPuzzleDatabases: async () => [] }));
vi.mock("@/components/coach/CoachPuzzles", () => ({ PuzzleSession: () => null }));
vi.mock("@/components/coach/MistakeDrill", () => ({ default: () => null }));
let move: ((uci: string) => void) | undefined;
vi.mock("@/components/coach/MistakeBoard", async (orig) => ({
  ...((await orig()) as object),
  MistakeBoard: (p: any) => {
    move = p.onMove;
    return <div data-testid="board">{p.fen}</div>;
  },
}));
const saveLesson = vi.fn(async () => {});
vi.mock("@/utils/training", async (orig) => {
  const real: any = await orig();
  return {
    ...real,
    training: {
      saveLesson: (...a: any[]) => saveLesson(...(a as [])),
      today: async () => ({ date: "2026-12-23" }),
      mistakes: async () => [],
    },
  };
});

import { parseLessons } from "@/components/coach/learn/format";
import LessonReader from "@/components/coach/learn/LessonReader";

const [LESSON] = parseLessons(
  "tactics",
  `== t | A test chapter | 2 | 5
why: because
B r3k2r/ppp2ppp/8/3N4/8/8/PPP2PPP/R3K2R w KQkq - 0 1
T Knights fork.
Q Win the rook.
S Nxc7+ Kd7 Nxa8
O Nf6+: The pawn takes it.
W The check comes first.
M Where? | On c7 | On h3
W Two targets.
R Checks first.`,
);

const sleep = (ms: number) => act(async () => new Promise((r) => setTimeout(r, ms)));
let box: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeAll(() => {
  window.matchMedia ||= ((q: string) => ({
    matches: false,
    media: q,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as any;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  saveLesson.mockClear();
  box = document.createElement("div");
  document.body.appendChild(box);
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});
const click = (label: string) =>
  act(async () => {
    const b = [...box.querySelectorAll("button")].find((x) => x.textContent === label);
    if (!b) throw new Error(`no button "${label}" in: ${box.textContent}`);
    b.click();
  });
const show = (check = false) =>
  act(async () =>
    root.render(
      <MantineProvider>
        <LessonReader lesson={LESSON} check={check} onExit={() => {}} />
      </MantineProvider>,
    ),
  );

test("read, solve, answer, and the chapter is learned", async () => {
  await show();
  expect(box.textContent).toContain("Knights fork.");
  await click("Next");
  expect(saveLesson).toHaveBeenLastCalledWith(
    expect.objectContaining({ step: 1, stage: 0 }),
    false,
  );
  expect(box.textContent).toContain("Win the rook.");
  await act(async () => move!("d5c7"));
  await sleep(500);
  await act(async () => move!("c7a8"));
  expect(box.textContent).toContain("The check comes first.");
  await click("Next");
  await click("On c7");
  expect(box.textContent).toContain("Two targets.");
  await click("Finish");
  expect(box.textContent).toContain("Chapter complete");
  expect(box.textContent).toContain("Checks first.");
  expect(saveLesson).toHaveBeenLastCalledWith(
    expect.objectContaining({ stage: 1, last: 100, due: "2026-12-26" }),
    true,
  );
});

test("a wrong move is explained, and help counts against the score", async () => {
  await show(true);
  // A check starts at the first exercise.
  expect(box.textContent).toContain("Win the rook.");
  await act(async () => move!("d5f6"));
  expect(box.textContent).toContain("The pawn takes it.");
  expect(move).toBeUndefined();
  await click("Try again");
  await act(async () => move!("d5c7"));
  await sleep(500);
  await act(async () => move!("c7a8"));
  await click("Next");
  await click("On h3");
  await click("Finish");
  expect(box.textContent).toContain("Not there yet");
  expect(saveLesson).toHaveBeenLastCalledWith(expect.objectContaining({ stage: 0, last: 0 }), true);
});
