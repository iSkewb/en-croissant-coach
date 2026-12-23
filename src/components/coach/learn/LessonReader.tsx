// One chapter: read with the board, solve on the board, and finish with what to remember.
import {
  Alert,
  Badge,
  Button,
  Group,
  List,
  Loader,
  Stack,
  Text,
  Title,
  UnstyledButton,
} from "@mantine/core";
import { IconBulb, IconCheck, IconX } from "@tabler/icons-react";
import { useAtomValue } from "jotai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Key } from "@lichess-org/chessground/types";
import { selectedPuzzleDbAtom } from "@/state/atoms";
import { getPuzzleDatabases } from "@/utils/puzzles";
import {
  type LessonProgress,
  type Mistake,
  type PuzzleProfile,
  tagLabel,
  training,
} from "@/utils/training";
import classes from "../Coach.module.css";
import { PuzzleSession } from "../CoachPuzzles";
import { gradeMove, sameMove } from "../drillLogic";
import { tzOffsetMinutes } from "../lesson/settings";
import MistakeDrill from "../MistakeDrill";
import { MistakeBoard } from "../MistakeBoard";
import { MoveList, PageHeader, plyOf } from "../ui";
import { useCoachEnginePath } from "../useEnginePath";
import { bookOf } from "./catalog";
import alternatives from "./data/alternatives.json";
import type { Lesson, Mark, QuizStep, ReadStep, TryStep } from "./format";
import { finishRun, PASS, STAGES } from "./mastery";
import { altKey, checkTry, runSteps, scoreOf, shuffled } from "./readerLogic";

const ALTERNATIVES = alternatives as Record<string, string[]>;

const toShape = (m: Mark): DrawShape => ({
  orig: m.from as Key,
  dest: m.to as Key | undefined,
  brush: m.brush,
});

/** Left/right arrow keys, ignored while typing. */
function useArrows(onLeft: () => void, onRight: () => void) {
  const ref = useRef({ onLeft, onRight });
  ref.current = { onLeft, onRight };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.matches?.("input, textarea, [contenteditable]")) return;
      if (e.key === "ArrowLeft") ref.current.onLeft();
      else if (e.key === "ArrowRight") ref.current.onRight();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

function ReadPage({
  step,
  onNext,
  onPrev,
  nextLabel,
}: {
  step: ReadStep;
  onNext: () => void;
  onPrev: (() => void) | null;
  nextLabel: string;
}) {
  const [at, setAt] = useState(0);
  const touched = useRef(false);
  const n = step.line.length;

  // Play the moves once, at a pace you can follow. Any click or key takes over.
  useEffect(() => {
    if (at >= n || touched.current) return;
    const t = setTimeout(() => setAt((k) => Math.min(n, k + 1)), at === 0 ? 500 : 700);
    return () => clearTimeout(t);
  }, [at, n]);

  const go = (k: number) => {
    touched.current = true;
    setAt(Math.max(0, Math.min(n, k)));
  };
  useArrows(
    () => (at > 0 ? go(at - 1) : onPrev?.()),
    () => (at < n ? go(at + 1) : onNext()),
  );

  const fen = at === 0 ? step.fen : step.line[at - 1].fen;
  return (
    <div className={classes.study}>
      {fen && (
        <MistakeBoard
          fen={fen}
          orientation={step.side}
          lastMove={at > 0 ? step.line[at - 1].uci : null}
          shapes={at === n ? step.marks.map(toShape) : []}
        />
      )}
      <div className={classes.side}>
        {n > 0 && step.fen && (
          <MoveList
            sans={step.line.map((p) => p.san)}
            at={at}
            onSelect={go}
            startPly={plyOf(step.fen)}
          />
        )}
        <Text className={classes.prose}>{step.text}</Text>
        <Group>
          {onPrev && (
            <Button variant="default" onClick={onPrev}>
              Back
            </Button>
          )}
          <Button onClick={onNext}>{nextLabel}</Button>
        </Group>
      </div>
    </div>
  );
}

type TryState = "solving" | "thinking" | "wrong" | "done";

function TryPage({
  step,
  lessonId,
  index,
  enginePath,
  onResult,
  onNext,
  nextLabel,
}: {
  step: TryStep;
  lessonId: string;
  index: number;
  enginePath: string | null;
  /** Called once: true when solved without help. */
  onResult: (clean: boolean) => void;
  onNext: () => void;
  nextLabel: string;
}) {
  const [ply, setPly] = useState(0);
  const [state, setState] = useState<TryState>("solving");
  const [board, setBoard] = useState<{ fen: string; uci: string | null }>({
    fen: step.fen,
    uci: null,
  });
  const [boardKey, setBoardKey] = useState(0);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [hint, setHint] = useState(0);
  const [helped, setHelped] = useState(false);
  const alive = useRef(true);
  const reported = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const report = (clean: boolean) => {
    if (reported.current) return;
    reported.current = true;
    onResult(clean);
  };

  /** Your move at `k` was right (or as good): show it, answer it, and ask for the next one. */
  function advance(k: number, clean: boolean, text: string | null) {
    const mine = step.solution[k];
    setBoard({ fen: mine.fen, uci: mine.uci });
    setHint(0);
    setNote(text ? { ok: true, text } : null);
    const reply = step.solution[k + 1];
    if (!step.solution[k + 2]) {
      const finish = () => {
        setPly(step.solution.length);
        setState("done");
        report(clean);
      };
      if (!reply) return finish();
      setState("thinking");
      setTimeout(() => {
        if (!alive.current) return;
        setBoard({ fen: reply.fen, uci: reply.uci });
        finish();
      }, 450);
      return;
    }
    setState("thinking");
    setTimeout(() => {
      if (!alive.current) return;
      setBoard({ fen: reply.fen, uci: reply.uci });
      setPly(k + 2);
      setState("solving");
    }, 450);
  }

  async function onMove(uci: string) {
    if (state !== "solving") return;
    const v = checkTry(step, ply, uci, ALTERNATIVES[altKey(lessonId, index, ply)]);
    if (v.kind === "illegal") return;
    const want = step.solution[ply];
    if (v.kind === "right") {
      if (v.done && !sameMove(uci, want.uci)) {
        // A different mate.
        setBoard({ fen: v.fen, uci });
        setPly(step.solution.length);
        setNote({ ok: true, text: `${v.san} is mate too.` });
        setState("done");
        report(!helped);
        return;
      }
      return advance(ply, !helped, null);
    }
    if (v.kind === "also")
      return advance(
        ply,
        !helped,
        `${v.san} is just as good. The lesson continues with ${want.san}.`,
      );

    setBoard({ fen: v.fen, uci });
    let text = v.text;
    if (!text && enginePath) {
      // Not a move the lesson foresaw: let the engine say what is wrong with it, if anything.
      setState("thinking");
      const before = ply === 0 ? step.fen : step.solution[ply - 1].fen;
      try {
        const [best] = await training.analyse(enginePath, before, 14, 1);
        const [reply] = await training.analyse(enginePath, v.fen, 14, 1);
        if (!alive.current) return;
        if (best && reply) {
          const drop = gradeMove(best.cp, -reply.cp).drop;
          if (drop <= 2)
            return advance(
              ply,
              !helped,
              `${v.san} works as well. The lesson continues with ${want.san}.`,
            );
          text = `The answer is ${reply.pvSan[0]}.`;
        }
      } catch {
        // No engine answer: the plain message below is enough.
      }
      if (!alive.current) return;
    }
    setHelped(true);
    setNote({ ok: false, text: `${v.san}: ${text ?? "there is something stronger."}` });
    setState("wrong");
  }

  function retry() {
    const back = ply === 0 ? { fen: step.fen, uci: null } : step.solution[ply - 1];
    setBoard({ fen: back.fen, uci: back.uci });
    setBoardKey((k) => k + 1);
    setNote(null);
    setState("solving");
  }

  function giveHint() {
    setHelped(true);
    if (hint === 0 && !step.hint) setHint(2);
    else setHint((h) => h + 1);
  }

  function show() {
    setHelped(true);
    advance(ply, false, `The move is ${step.solution[ply].san}.`);
  }

  useArrows(
    () => {},
    () => {
      if (state === "done") onNext();
    },
  );

  const from = step.solution[ply]?.uci.slice(0, 2) ?? null;
  const turn = step.side === "white" ? "White" : "Black";
  return (
    <div className={classes.study}>
      <MistakeBoard
        key={boardKey}
        fen={board.fen}
        orientation={step.side}
        lastMove={board.uci}
        onMove={state === "solving" ? onMove : undefined}
        highlightSquare={state === "solving" && hint >= 2 ? from : null}
      />
      <div className={classes.side}>
        <div>
          <Text size="sm" c="dimmed">
            {state === "done" ? "Solved" : step.lead ? `After ${step.lead}` : `${turn} to move`}
          </Text>
          <Text className={classes.prose} fw={550}>
            {step.prompt}
          </Text>
        </div>
        {hint >= 1 && step.hint && state !== "done" && (
          <Text c="dimmed">
            <IconBulb size={16} style={{ verticalAlign: "-2px" }} /> {step.hint}
          </Text>
        )}
        {note && (
          <Alert
            color={note.ok ? "teal" : "red"}
            icon={note.ok ? <IconCheck size={18} /> : <IconX size={18} />}
            aria-live="polite"
          >
            {note.text}
          </Alert>
        )}
        {state === "done" && (
          <>
            <MoveList
              sans={step.solution.map((p) => p.san)}
              at={0}
              startPly={plyOf(step.fen)}
              onSelect={(k) =>
                setBoard({ fen: step.solution[k - 1].fen, uci: step.solution[k - 1].uci })
              }
            />
            <Text className={classes.prose}>{step.why}</Text>
          </>
        )}
        <Group>
          {state === "wrong" && <Button onClick={retry}>Try again</Button>}
          {(state === "solving" || state === "wrong") &&
            (hint < 2 ? (
              <Button
                variant="default"
                onClick={() => {
                  if (state === "wrong") retry();
                  giveHint();
                }}
              >
                Hint
              </Button>
            ) : (
              <Button variant="default" onClick={show}>
                Show the move
              </Button>
            ))}
          {state === "done" && <Button onClick={onNext}>{nextLabel}</Button>}
        </Group>
      </div>
    </div>
  );
}

function QuizPage({
  step,
  onResult,
  onNext,
  nextLabel,
}: {
  step: QuizStep;
  onResult: (clean: boolean) => void;
  onNext: () => void;
  nextLabel: string;
}) {
  const options = useMemo(() => shuffled(step.options, step.question), [step]);
  const [picked, setPicked] = useState<string | null>(null);
  const right = step.options[0];
  useArrows(
    () => {},
    () => {
      if (picked) onNext();
    },
  );
  return (
    <div className={classes.study}>
      {step.fen && <MistakeBoard fen={step.fen} orientation={step.side} />}
      <div className={classes.side}>
        {step.lead && (
          <Text size="sm" c="dimmed">
            After {step.lead}
          </Text>
        )}
        <Text className={classes.prose} fw={550}>
          {step.question}
        </Text>
        <Stack gap={8}>
          {options.map((o) => (
            <UnstyledButton
              key={o}
              className={classes.option}
              data-locked={picked !== null || undefined}
              data-state={
                picked === null
                  ? undefined
                  : o === right
                    ? "right"
                    : o === picked
                      ? "wrong"
                      : undefined
              }
              onClick={() => {
                if (picked !== null) return;
                setPicked(o);
                onResult(o === right);
              }}
            >
              {o}
            </UnstyledButton>
          ))}
        </Stack>
        {picked !== null && (
          <>
            <Text className={classes.prose} aria-live="polite">
              {step.why || (picked === right ? "Right." : `The answer is: ${right}`)}
            </Text>
            <Group>
              <Button onClick={onNext}>{nextLabel}</Button>
            </Group>
          </>
        )}
      </div>
    </div>
  );
}

/** Practise the idea right away: puzzles on the theme, or the same mistake from your own games. */
type Extra =
  | { kind: "puzzles"; db: string; profile: PuzzleProfile }
  | { kind: "mistakes"; list: Mistake[] };

function Finish({
  lesson,
  progress,
  score,
  onExtra,
  onExit,
  onNextLesson,
  nextTitle,
}: {
  lesson: Lesson;
  progress: LessonProgress | null;
  score: number | null;
  onExtra: (e: Extra) => void;
  onExit: () => void;
  onNextLesson?: () => void;
  nextTitle?: string;
}) {
  const selectedDb = useAtomValue(selectedPuzzleDbAtom);
  const [puzzles, setPuzzles] = useState<Extra | null>(null);
  const [mine, setMine] = useState<Mistake[]>([]);

  useEffect(() => {
    let on = true;
    (async () => {
      const dbs = await getPuzzleDatabases().catch(() => []);
      const db = (dbs.find((d) => d.path === selectedDb) ?? dbs[0])?.path;
      const profile = db ? await training.puzzleProfile().catch(() => null) : null;
      if (on && db && profile && lesson.themes.length > 0 && lesson.track !== "openings")
        setPuzzles({ kind: "puzzles", db, profile });
    })();
    (async () => {
      const found: Mistake[] = [];
      for (const tag of lesson.tags.filter((t) => t !== "positional").slice(0, 3))
        found.push(...(await training.mistakes({ tag, limit: 6 }).catch(() => [])));
      const unique = [...new Map(found.map((m) => [m.id, m])).values()].filter(
        (m) => m.severity !== "inaccuracy",
      );
      if (on) setMine(unique.slice(0, 5));
    })();
    return () => {
      on = false;
    };
  }, [lesson, selectedDb]);

  const passed = score === null || score >= PASS;
  return (
    <Stack gap="lg" maw={680}>
      <div>
        <Title order={2} fz={24}>
          {passed ? "Chapter complete" : "Not there yet"}
        </Title>
        {score !== null && (
          <Text c="dimmed" mt={4}>
            {score}% solved without help.
            {progress &&
              passed &&
              ` This chapter is now “${STAGES[progress.stage].toLowerCase()}”.`}
            {!passed && ` You need ${PASS}% to pass, so it comes back in two days.`}
            {passed && progress?.due && ` Next check: ${niceDate(progress.due)}.`}
          </Text>
        )}
      </div>
      {lesson.rules.length > 0 && (
        <div className={classes.surface}>
          <Text fw={600} mb={8}>
            Remember
          </Text>
          <List spacing={6}>
            {lesson.rules.map((r) => (
              <List.Item key={r}>{r}</List.Item>
            ))}
          </List>
        </div>
      )}
      <Group>
        {onNextLesson && <Button onClick={onNextLesson}>Next: {nextTitle}</Button>}
        {puzzles && (
          <Button variant="default" onClick={() => onExtra(puzzles)}>
            5 puzzles on this
          </Button>
        )}
        {mine.length > 0 && (
          <Button variant="default" onClick={() => onExtra({ kind: "mistakes", list: mine })}>
            {mine.length} from your own games
          </Button>
        )}
        <Button variant="subtle" onClick={onExit}>
          Done
        </Button>
      </Group>
      {lesson.books.length > 0 && (
        <Text size="sm" c="dimmed">
          Go deeper: {lesson.books.join(" · ")}
        </Text>
      )}
    </Stack>
  );
}

export const niceDate = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "long" });

export default function LessonReader({
  lesson,
  progress,
  check = false,
  save = true,
  onProgress,
  onExit,
  exitLabel,
  onNextLesson,
  nextTitle,
}: {
  lesson: Lesson;
  progress?: LessonProgress;
  /** Only the exercises (a spaced check). */
  check?: boolean;
  /** Lines you practise from the opening index are not chapters, so nothing is stored. */
  save?: boolean;
  onProgress?: (p: LessonProgress) => void;
  onExit: () => void;
  exitLabel?: string;
  onNextLesson?: () => void;
  nextTitle?: string;
}) {
  const steps = useMemo(() => runSteps(lesson, check), [lesson, check]);
  const enginePath = useCoachEnginePath();
  const [at, setAt] = useState(() =>
    !check && progress?.stage === 0 && progress.step < steps.length ? progress.step : 0,
  );
  const [results, setResults] = useState<Record<number, boolean>>({});
  const [finished, setFinished] = useState<{
    progress: LessonProgress | null;
    score: number | null;
  } | null>(null);
  const [extra, setExtra] = useState<Extra | null>(null);

  const store = useCallback(
    (p: LessonProgress, done: boolean) => {
      if (!save) return;
      training.saveLesson(p, done).catch(() => {});
      onProgress?.(p);
    },
    [save, onProgress],
  );

  // Remember where you are, so a chapter can be left and picked up later.
  useEffect(() => {
    if (check || at === 0 || finished || (progress && progress.stage > 0)) return;
    store(
      {
        lessonId: lesson.id,
        stage: 0,
        due: null,
        best: 0,
        last: 0,
        runs: 0,
        ...progress,
        step: at,
      },
      false,
    );
    // Only when the page changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at]);

  async function next() {
    if (at + 1 < steps.length) return setAt(at + 1);
    const tried = Object.keys(results).length > 0;
    const score = tried ? scoreOf(results) : null;
    if (!save) return setFinished({ progress: null, score });
    const today =
      (await training.today(tzOffsetMinutes()).catch(() => null))?.date ??
      new Date().toISOString().slice(0, 10);
    const p = finishRun(progress, lesson.id, score ?? 100, today);
    store(p, true);
    setFinished({ progress: p, score });
  }

  const book = bookOf(lesson.track);
  const header = (
    <PageHeader
      title={lesson.title}
      text={at === 0 && !finished && !check ? lesson.why : undefined}
      onBack={onExit}
      backLabel={exitLabel ?? book.title}
      right={check && !finished ? <Badge variant="light">Check</Badge> : undefined}
    />
  );

  if (extra?.kind === "puzzles")
    return (
      <Stack gap="lg">
        <PuzzleSession
          db={extra.db}
          target={{ title: lesson.title, themes: lesson.themes }}
          profile={extra.profile}
          onProfile={(profile) => setExtra({ ...extra, profile })}
          onExit={() => setExtra(null)}
          count={5}
          exitLabel="Back to the chapter"
        />
      </Stack>
    );
  if (extra?.kind === "mistakes")
    return (
      <Stack gap="lg">
        <PageHeader
          title="From your own games"
          text={extra.list
            .map((m) => tagLabel(m.tags[0] ?? ""))
            .filter((t, i, a) => t && a.indexOf(t) === i)
            .join(", ")}
          onBack={() => setExtra(null)}
          backLabel={lesson.title}
        />
        <MistakeDrill
          fixedCards={extra.list.map((mistake) => ({ mistake, cardJson: null, focus: false }))}
          onFinished={() => setExtra(null)}
          finishLabel="Back to the chapter"
        />
      </Stack>
    );
  if (finished)
    return (
      <Stack gap="xl">
        {header}
        <Finish
          lesson={lesson}
          progress={finished.progress}
          score={finished.score}
          onExtra={setExtra}
          onExit={onExit}
          onNextLesson={onNextLesson}
          nextTitle={nextTitle}
        />
      </Stack>
    );

  const cur = steps[at];
  if (!cur) return <Loader />;
  const nextLabel = at + 1 < steps.length ? "Next" : "Finish";
  const result = (clean: boolean) => setResults((r) => ({ ...r, [cur.index]: clean }));
  return (
    <Stack gap="lg">
      {header}
      <div className={classes.steps} aria-label={`Page ${at + 1} of ${steps.length}`}>
        {steps.map((s, k) => (
          <span
            key={s.index}
            className={classes.stepDot}
            data-state={
              k === at
                ? "now"
                : s.index in results
                  ? results[s.index]
                    ? "clean"
                    : "helped"
                  : k < at
                    ? "done"
                    : undefined
            }
          />
        ))}
      </div>
      {cur.step.kind === "read" ? (
        <ReadPage
          key={cur.index}
          step={cur.step}
          onNext={next}
          onPrev={at > 0 ? () => setAt(at - 1) : null}
          nextLabel={nextLabel}
        />
      ) : cur.step.kind === "try" ? (
        <TryPage
          key={cur.index}
          step={cur.step}
          lessonId={lesson.id}
          index={cur.index}
          enginePath={enginePath}
          onResult={result}
          onNext={next}
          nextLabel={nextLabel}
        />
      ) : (
        <QuizPage
          key={cur.index}
          step={cur.step}
          onResult={result}
          onNext={next}
          nextLabel={nextLabel}
        />
      )}
    </Stack>
  );
}
