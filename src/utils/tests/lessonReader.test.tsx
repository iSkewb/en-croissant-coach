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
const analyse = vi.fn();
let engine: string | null = null;
vi.mock("@/components/coach/useEnginePath", () => ({ useCoachEnginePath: () => engine }));
vi.mock("@/utils/training", async (orig) => {
  const real: any = await orig();
  return {
    ...real,
    training: {
      saveLesson: (...a: any[]) => saveLesson(...(a as [])),
      analyse: (...a: any[]) => analyse(...a),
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
  analyse.mockReset();
  engine = null;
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
const show = (check = false, lesson = LESSON) =>
  act(async () =>
    root.render(
      <MantineProvider>
        <LessonReader lesson={lesson} check={check} onExit={() => {}} />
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

const chapter = (body: string) =>
  parseLessons("tactics", `== p | Hands on | 2 | 5\nwhy: because\n${body}\nR Play it.`)[0];

test("you play the moves of a line, and the text follows once you have", async () => {
  await show(false, chapter("B start\nL e4 e5 Nf3\nT Knights before bishops."));
  expect(box.textContent).toContain("Play the move for White");
  expect(box.textContent).not.toContain("Knights before bishops.");
  await act(async () => move!("d2d4"));
  expect(box.textContent).toContain("d4 is not the move here");
  await act(async () => move!("e2e4"));
  await sleep(800); // Black answers by itself.
  expect(box.textContent).toContain("1 move to go.");
  await act(async () => move!("g1f3"));
  expect(box.textContent).toContain("Knights before bishops.");
});

test("a line can be watched instead", async () => {
  await show(false, chapter("B start\nL e4 e5\nT Two pawns."));
  await click("Just watch");
  expect(box.textContent).toContain("Two pawns.");
  expect(move).toBeUndefined();
  await click("Play the moves myself");
  expect(box.textContent).toContain("Play the move for White");
});

const PLAY = chapter(
  "B 6k1/5ppp/8/8/8/8/5PPP/3RR1K1 w - - 0 1\nP win 1 | Keep it.\nW Rooks belong on open files.",
);
const line = (cp: number, uci: string, san: string) => [
  { cp, mate: null, pvUci: [uci], pvSan: [san] },
];

test("playing it out: a slip is taken back, a good move is answered", async () => {
  engine = "/engine";
  await show(false, PLAY);
  analyse.mockResolvedValueOnce(line(900, "d1d8", "Rd8#")); // the start
  analyse.mockResolvedValueOnce(line(0, "g8f8", "Kf8")); // after your slip
  await act(async () => move!("d1a1"));
  expect(box.textContent).toContain("Ra1 lets it slip. The answer is Kf8.");
  await click("Take it back");
  analyse.mockResolvedValueOnce(line(-900, "g7g6", "g6"));
  await act(async () => move!("d1d7"));
  expect(box.textContent).toContain("You kept the advantage.");
  expect(box.textContent).toContain("Rooks belong on open files.");
  await click("Finish");
  // One slip that you repaired still counts as solved.
  expect(box.textContent).toContain("Chapter complete");
});

test("playing it out: mate ends it at once", async () => {
  engine = "/engine";
  await show(false, PLAY);
  await act(async () => move!("d1d8"));
  expect(box.textContent).toContain("Checkmate.");
  expect(analyse).not.toHaveBeenCalled();
});

test("without an engine the chapter can still be finished", async () => {
  await show(false, PLAY);
  expect(box.textContent).toContain("You need an engine");
  await click("Skip");
  expect(box.textContent).toContain("Chapter complete");
});
