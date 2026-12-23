// A full review of one game: graph, graded moves, plain words for each move, a retry of your
// mistakes, and questions to the coach.
import {
  Alert,
  Badge,
  Button,
  Collapse,
  Group,
  Progress,
  ScrollArea,
  SegmentedControl,
  Stack,
  Text,
} from "@mantine/core";
import { useNavigate } from "@tanstack/react-router";
import { useSetAtom } from "jotai";
import { useCallback, useEffect, useMemo, useState } from "react";
import { events } from "@/bindings";
import { activeTabAtom, tabsAtom } from "@/state/atoms";
import { createTab } from "@/utils/tabs";
import {
  type GameReview as Review,
  type GameSummary,
  REVIEW_PROGRESS_ID,
  type ReviewMove,
  training,
} from "@/utils/training";
import classes from "../Coach.module.css";
import { gradeMove, playUci, sameMove } from "../drillLogic";
import { START_FEN } from "../learn/format";
import type { NamedRow } from "../learn/openings";
import { MistakeBoard, uciToShape } from "../MistakeBoard";
import { MoveList, PageHeader, plyOf } from "../ui";
import { useCoachEnginePath } from "../useEnginePath";
import AskCoach from "./AskCoach";
import {
  evalText,
  gradeCounts,
  GRADES,
  isError,
  isSerious,
  moveComment,
  moveNo,
  openingOf,
  outcome,
  summary,
  whiteChance,
} from "./reviewLogic";

const DEPTH = 15;

function Graph({
  moves,
  at,
  onSelect,
}: {
  moves: ReviewMove[];
  at: number;
  onSelect: (at: number) => void;
}) {
  const n = moves.length;
  const W = 1000;
  const H = 120;
  const x = (k: number) => (n <= 1 ? 0 : (k / (n - 1)) * W);
  const y = (m: ReviewMove) => H - (whiteChance(m) / 100) * H;
  const line = moves.map((m, k) => `${x(k)},${y(m)}`).join(" ");
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      role="img"
      aria-label="Winning chances through the game, White at the top"
      style={{
        width: "100%",
        height: "clamp(48px, 10vh, 88px)",
        display: "block",
        borderRadius: 8,
        cursor: "pointer",
        background: "light-dark(#c9cbd1, #26272b)",
      }}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        onSelect(Math.round(((e.clientX - r.left) / r.width) * (n - 1)) + 1);
      }}
    >
      <polygon points={`0,${H} ${line} ${W},${H}`} fill="light-dark(#ffffff, #d6d7db)" />
      <line
        x1={0}
        x2={W}
        y1={H / 2}
        y2={H / 2}
        stroke="var(--mantine-color-gray-6)"
        strokeWidth={1}
        vectorEffect="non-scaling-stroke"
        strokeDasharray="4 4"
      />
      {moves.map((m, k) =>
        isSerious(m.grade) ? (
          <line
            key={m.ply}
            x1={x(k)}
            x2={x(k)}
            y1={y(m)}
            y2={y(m)}
            stroke={`var(--mantine-color-${GRADES[m.grade].color}-6)`}
            strokeWidth={9}
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        ) : null,
      )}
      {at > 0 && (
        <line
          x1={x(at - 1)}
          x2={x(at - 1)}
          y1={0}
          y2={H}
          stroke="var(--mantine-primary-color-filled)"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  );
}

/** Find a better move in each position where you went wrong. */
function Retry({
  moves,
  side,
  enginePath,
  onExit,
}: {
  moves: ReviewMove[];
  side: "white" | "black";
  enginePath: string;
  onExit: () => void;
}) {
  const [i, setI] = useState(0);
  const [state, setState] = useState<"solving" | "thinking" | "wrong" | "done">("solving");
  const [board, setBoard] = useState<{ fen: string; uci: string | null }>({
    fen: moves[0].fenBefore,
    uci: null,
  });
  const [boardKey, setBoardKey] = useState(0);
  const [note, setNote] = useState("");
  const [solved, setSolved] = useState(0);
  const [helped, setHelped] = useState(false);
  const m = moves[i];

  function load(k: number) {
    setI(k);
    setState("solving");
    setNote("");
    setHelped(false);
    if (moves[k]) setBoard({ fen: moves[k].fenBefore, uci: null });
    setBoardKey((b) => b + 1);
  }
  function good(san: string, fen: string, uci: string, text: string) {
    setBoard({ fen, uci });
    setNote(text || `${san} is right.`);
    if (!helped) setSolved((s) => s + 1);
    setState("done");
  }
  async function onMove(uci: string) {
    const r = playUci(m.fenBefore, uci);
    if (!r || state !== "solving") return;
    if (sameMove(uci, m.bestUci) || r.mate)
      return good(r.san, r.fen, uci, `${r.san} is the best move.`);
    setBoard({ fen: r.fen, uci });
    setState("thinking");
    try {
      const [best] = await training.analyse(enginePath, m.fenBefore, DEPTH, 1);
      const [reply] = await training.analyse(enginePath, r.fen, DEPTH, 1);
      const drop = best ? gradeMove(best.cp, reply ? -reply.cp : 0).drop : 100;
      if (drop <= 5)
        return good(
          r.san,
          r.fen,
          uci,
          `${r.san} is good too. The engine's choice was ${m.bestSan}.`,
        );
      setNote(
        uci === m.uci
          ? `${r.san} is what you played in the game.`
          : `${r.san} isn't it${reply ? `: ${reply.pvSan[0]} is the answer` : ""}.`,
      );
    } catch (e) {
      setNote(String(e));
    }
    setHelped(true);
    setState("wrong");
  }

  if (!m)
    return (
      <Stack>
        <Text fz={19} fw={600}>
          {solved} of {moves.length} found on your own
        </Text>
        <Text c="dimmed">The serious ones also come back in My mistakes on later days.</Text>
        <Group>
          <Button onClick={onExit}>Back to the review</Button>
        </Group>
      </Stack>
    );
  return (
    <div className={classes.study}>
      <MistakeBoard
        key={boardKey}
        fen={board.fen}
        orientation={side}
        lastMove={board.uci}
        onMove={state === "solving" ? onMove : undefined}
        shapes={state === "solving" ? [uciToShape(m.uci, "red")].filter((s) => s !== null) : []}
      />
      <div className={classes.side}>
        <div>
          <Text size="sm" c="dimmed">
            {i + 1} of {moves.length}
          </Text>
          <Text className={classes.prose} fw={550}>
            In the game you played {moveNo(m.ply)}
            {m.san}. Find something better.
          </Text>
        </div>
        {note && <Alert color={state === "done" ? "teal" : "red"}>{note}</Alert>}
        {state === "done" && m.why.map((w) => <Text key={w}>{w}</Text>)}
        <Group>
          {state === "wrong" && (
            <Button
              onClick={() => {
                setBoard({ fen: m.fenBefore, uci: null });
                setBoardKey((b) => b + 1);
                setNote("");
                setState("solving");
              }}
            >
              Try again
            </Button>
          )}
          {(state === "solving" || state === "wrong") && (
            <Button
              variant="default"
              onClick={() => {
                const r = playUci(m.fenBefore, m.bestUci);
                setHelped(true);
                if (r) setBoard({ fen: r.fen, uci: m.bestUci });
                setNote(`${m.bestSan} was the move.`);
                setState("done");
              }}
            >
              Show the move
            </Button>
          )}
          {state === "done" && (
            <Button onClick={() => load(i + 1)}>{i + 1 < moves.length ? "Next" : "Finish"}</Button>
          )}
          <Button variant="subtle" onClick={onExit}>
            Back to the review
          </Button>
        </Group>
      </div>
    </div>
  );
}

function Counts({ moves }: { moves: ReviewMove[] }) {
  const w = gradeCounts(moves, "white");
  const b = gradeCounts(moves, "black");
  const keys = (Object.keys(GRADES) as (keyof typeof GRADES)[]).filter(
    (g) => w[g] + b[g] > 0 && g !== "forced",
  );
  return (
    <Stack gap={4}>
      {keys.map((g) => (
        <Group key={g} gap="xs" wrap="nowrap">
          <Text size="sm" w={28} ta="right">
            {w[g]}
          </Text>
          <Badge color={GRADES[g].color} variant="light" w={120}>
            {GRADES[g].label}
          </Badge>
          <Text size="sm" w={28}>
            {b[g]}
          </Text>
        </Group>
      ))}
    </Stack>
  );
}

export default function GameReview({
  game,
  onExit,
  exitLabel = "Games",
}: {
  game: GameSummary;
  onExit: () => void;
  exitLabel?: string;
}) {
  const enginePath = useCoachEnginePath();
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [at, setAt] = useState(0);
  const [view, setView] = useState("moves");
  const [showLine, setShowLine] = useState<{ kind: "best" | "reply"; k: number } | null>(null);
  const [retry, setRetry] = useState(false);
  const [details, setDetails] = useState(false);
  const [rows, setRows] = useState<NamedRow[]>([]);
  const setTabs = useSetAtom(tabsAtom);
  const setActiveTab = useSetAtom(activeTabAtom);
  const navigate = useNavigate();
  const you = game.color;

  useEffect(() => {
    const un = events.progressEvent.listen(({ payload }) => {
      if (payload.id === REVIEW_PROGRESS_ID) setProgress(payload.progress);
    });
    return () => {
      un.then((f) => f());
    };
  }, []);
  useEffect(() => {
    import("../learn/data/openings.json")
      .then((m) => setRows(m.default as unknown as NamedRow[]))
      .catch(() => {});
  }, []);

  useEffect(() => {
    let on = true;
    // Strict mode mounts twice; the short wait keeps that from starting two reviews.
    const t = setTimeout(() => {
      training
        .review(game.id, enginePath ?? "", DEPTH)
        .then((r) => {
          if (on && r) setReview(r);
        })
        .catch(
          (e) =>
            on &&
            setError(enginePath ? String(e) : "Add an engine on the Engines page to review games."),
        );
    }, 50);
    return () => {
      on = false;
      clearTimeout(t);
      training.cancelReview().catch(() => {});
    };
  }, [game.id, enginePath]);

  const moves = useMemo(() => review?.moves ?? [], [review]);
  const go = useCallback(
    (k: number) => {
      setShowLine(null);
      setAt(Math.max(0, Math.min(moves.length, k)));
    },
    [moves.length],
  );
  useEffect(() => {
    if (retry) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.matches?.("input, textarea")) return;
      if (e.key === "ArrowLeft") go(at - 1);
      else if (e.key === "ArrowRight") go(at + 1);
      else if (e.key === "Home") go(0);
      else if (e.key === "End") go(moves.length);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [at, go, moves.length, retry]);

  const sans = useMemo(() => moves.map((m) => m.san), [moves]);
  const opening = useMemo(
    () => (review?.startFen ? null : openingOf(sans, rows)),
    [sans, rows, review?.startFen],
  );
  const mine = useMemo(
    () => moves.filter((m) => m.color === you && isSerious(m.grade)),
    [moves, you],
  );

  const title = `${game.white || "White"} – ${game.black || "Black"}`;
  const result = outcome(game.result, you);
  const header = (
    <PageHeader
      title={title}
      text={[
        result === "win"
          ? "You won"
          : result === "loss"
            ? "You lost"
            : result === "draw"
              ? "Draw"
              : null,
        opening?.name ?? game.opening,
        game.date,
      ]
        .filter(Boolean)
        .join(" · ")}
      onBack={onExit}
      backLabel={exitLabel}
      right={
        review && !retry && mine.length > 0 ? (
          <Button onClick={() => setRetry(true)}>
            Retry my {mine.length === 1 ? "mistake" : `${mine.length} mistakes`}
          </Button>
        ) : undefined
      }
    />
  );

  if (error)
    return (
      <Stack gap="lg">
        {header}
        <Alert color="red">{error}</Alert>
      </Stack>
    );
  if (!review)
    return (
      <Stack gap="lg" maw={520}>
        {header}
        <Text>
          Reviewing every move of both sides. It is kept, so this only happens once per game.
        </Text>
        <Progress value={progress} animated aria-label="Review progress" />
      </Stack>
    );
  if (retry && enginePath)
    return (
      <Stack gap="lg">
        {header}
        <Retry moves={mine} side={you} enginePath={enginePath} onExit={() => setRetry(false)} />
      </Stack>
    );

  const cur = at > 0 ? moves[at - 1] : null;
  // The board shows the game, or a line the engine suggests.
  let fen = cur
    ? (playUci(cur.fenBefore, cur.uci)?.fen ?? cur.fenBefore)
    : (moves[0]?.fenBefore ?? review.startFen ?? "");
  let last = cur?.uci ?? null;
  if (cur && showLine) {
    const line = showLine.kind === "best" ? cur.bestLineUci : cur.replyLineUci;
    let f = showLine.kind === "best" ? cur.fenBefore : fen;
    for (let k = 0; k < showLine.k; k++) {
      const r = playUci(f, line[k]);
      if (!r) break;
      f = r.fen;
      last = line[k];
    }
    if (showLine.k === 0) last = null;
    fen = f;
  }
  const bad = cur ? isError(cur.grade) : false;
  const shapes =
    cur && bad && !showLine ? [uciToShape(cur.bestUci, "green")].filter((s) => s !== null) : [];
  const nextError = moves.findIndex((m, k) => k >= at && m.color === you && isSerious(m.grade));

  async function openInBoard() {
    let text = "";
    const first = moves[0]?.fenBefore ? plyOf(moves[0].fenBefore) : 0;
    sans.forEach((s, k) => {
      const ply = first + k;
      if (ply % 2 === 0) text += `${ply / 2 + 1}. `;
      else if (k === 0) text += `${(ply + 1) / 2}... `;
      text += `${s} `;
    });
    await createTab({
      tab: { name: title, type: "analysis" },
      setTabs,
      setActiveTab,
      pgn: text,
      headers: {
        id: 0,
        fen: review?.startFen ?? START_FEN,
        event: "",
        site: game.url ?? "",
        white: game.white,
        black: game.black,
        result: (["1-0", "0-1", "1/2-1/2"].includes(game.result) ? game.result : "*") as "*",
        orientation: you,
      },
      position: Array(at).fill(0),
    });
    navigate({ to: "/" });
  }

  return (
    <Stack gap="lg">
      {header}
      <Text className={classes.prose} maw={760}>
        {summary(review, you)}
      </Text>
      <Graph moves={moves} at={at} onSelect={go} />
      <div className={`${classes.study} ${classes.underGraph}`}>
        <Stack gap="xs">
          <MistakeBoard fen={fen} orientation={you} lastMove={last} shapes={shapes} />
          <Group justify="center" gap="xs">
            <Button variant="default" size="xs" onClick={() => go(at - 1)} disabled={at === 0}>
              Back
            </Button>
            <Button
              variant="default"
              size="xs"
              onClick={() => go(at + 1)}
              disabled={at >= moves.length}
            >
              Forward
            </Button>
            <Button
              size="xs"
              variant="light"
              disabled={nextError < 0}
              onClick={() => go(nextError + 1)}
            >
              Next mistake
            </Button>
          </Group>
        </Stack>
        <div className={classes.side}>
          <SegmentedControl
            value={view}
            onChange={setView}
            data={[
              { value: "moves", label: "Moves" },
              { value: "ask", label: "Ask Coach" },
            ]}
          />
          {cur ? (
            <div aria-live="polite">
              <Group gap="xs" mb={6}>
                <Text fw={650} fz={19}>
                  {moveNo(cur.ply)}
                  {cur.san}
                </Text>
                <Badge color={GRADES[cur.grade].color} variant="light">
                  {GRADES[cur.grade].label}
                </Badge>
                <Text size="sm" c="dimmed">
                  {evalText(cur)}
                </Text>
              </Group>
              {view === "moves" &&
                moveComment(cur, you).map((t) => (
                  <Text key={t} style={{ lineHeight: 1.55 }}>
                    {t}
                  </Text>
                ))}
            </div>
          ) : (
            <Text c="dimmed">Step through the game with the arrow keys, or click the graph.</Text>
          )}
          {view === "ask" ? (
            <AskCoach
              fen={cur ? cur.fenBefore : fen}
              side={you}
              playedUci={cur?.uci ?? null}
              movesBefore={sans.slice(0, Math.max(0, at - 1))}
              suggestions={
                cur
                  ? [
                      `Why is ${cur.san} ${bad ? "a problem" : "a good move"}?`,
                      ...(bad ? [`What is the idea behind ${cur.bestSan}?`] : []),
                      "What is the plan for me here?",
                    ]
                  : undefined
              }
            />
          ) : (
            <>
              {cur && bad && cur.bestLine.length > 0 && (
                <div>
                  <Text size="sm" c="dimmed">
                    Better
                  </Text>
                  <MoveList
                    sans={cur.bestLine}
                    startPly={cur.ply}
                    at={showLine?.kind === "best" ? showLine.k : 0}
                    onSelect={(k) => setShowLine({ kind: "best", k })}
                  />
                </div>
              )}
              {cur && bad && cur.replyLine.length > 0 && (
                <div>
                  <Text size="sm" c="dimmed">
                    What it allows
                  </Text>
                  <MoveList
                    sans={cur.replyLine}
                    startPly={cur.ply + 1}
                    at={showLine?.kind === "reply" ? showLine.k : 0}
                    onSelect={(k) => setShowLine({ kind: "reply", k })}
                  />
                </div>
              )}
              {showLine && (
                <Button
                  variant="subtle"
                  size="compact-sm"
                  w="fit-content"
                  onClick={() => setShowLine(null)}
                >
                  Back to the game
                </Button>
              )}
              <ScrollArea.Autosize mah={240}>
                <MoveList
                  sans={sans}
                  at={at}
                  onSelect={go}
                  suffix={(k) =>
                    GRADES[moves[k].grade].mark ? (
                      <Text span size="sm" fw={700} c={GRADES[moves[k].grade].color}>
                        {GRADES[moves[k].grade].mark}
                      </Text>
                    ) : null
                  }
                />
              </ScrollArea.Autosize>
            </>
          )}
          <Group gap="xs">
            <Button variant="subtle" size="compact-sm" onClick={() => setDetails((d) => !d)}>
              {details ? "Hide numbers" : "Accuracy and counts"}
            </Button>
            <Button variant="subtle" size="compact-sm" onClick={openInBoard}>
              Open in analysis board
            </Button>
          </Group>
          <Collapse expanded={details}>
            <Text size="sm" mb="xs">
              Accuracy: White {Math.round(review.whiteAccuracy)}%, Black{" "}
              {Math.round(review.blackAccuracy)}%
            </Text>
            <Counts moves={moves} />
          </Collapse>
        </div>
      </div>
    </Stack>
  );
}
