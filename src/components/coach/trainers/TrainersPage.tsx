// Practice games. Short rounds with one clear skill each; scores are only compared with your own.
import {
  Alert,
  Button,
  Group,
  Loader,
  SimpleGrid,
  Stack,
  Text,
  UnstyledButton,
} from "@mantine/core";
import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Key } from "@lichess-org/chessground/types";
import { useAtomValue } from "jotai";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { selectedPuzzleDbAtom } from "@/state/atoms";
import { getPuzzleDatabases } from "@/utils/puzzles";
import { type GameBest, type Mistake, training } from "@/utils/training";
import classes from "../Coach.module.css";
import { playUci, sameMove } from "../drillLogic";
import { allChapters, loadLesson } from "../learn/catalog";
import alternatives from "../learn/data/alternatives.json";
import type { TryStep } from "../learn/format";
import { altKey } from "../learn/readerLogic";
import { MistakeBoard, uciToShape } from "../MistakeBoard";
import { PageHeader, Piece, plyOf } from "../ui";
import {
  type AheadCard,
  aheadCards,
  type GameId,
  type GameInfo,
  type KnightCard,
  knightCard,
  knightFen,
  knightJumps,
  looseBoards,
  mix,
  type SafeCard,
  safeCards,
  seeded,
  shortestRoute,
  suggestGame,
  TRAINERS,
} from "./trainerLogic";

const PIECES: Record<GameId, string> = {
  loose: "bishop-white",
  safe: "rook-black",
  sprint: "queen-black",
  ahead: "king-black",
  knight: "knight-black",
};
const ALTERNATIVES = alternatives as Record<string, string[]>;

/** A board whose squares can be clicked. The buttons lie over it, so any position works. */
export function ClickBoard({
  fen,
  orientation,
  shapes = [],
  lastMove,
  onSquare,
}: {
  fen: string;
  orientation: "white" | "black";
  shapes?: DrawShape[];
  lastMove?: string | null;
  onSquare?: (sq: string) => void;
}) {
  const files = orientation === "white" ? "abcdefgh" : "hgfedcba";
  const ranks = orientation === "white" ? "87654321" : "12345678";
  return (
    <div
      style={{
        position: "relative",
        width: "min(calc(100vh - var(--board-chrome, 215px)), 62vw)",
        minWidth: 320,
        maxWidth: "100%",
      }}
    >
      <MistakeBoard fen={fen} orientation={orientation} shapes={shapes} lastMove={lastMove} />
      {onSquare && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "grid",
            gridTemplate: "repeat(8, 1fr) / repeat(8, 1fr)",
            zIndex: 5,
          }}
        >
          {[...ranks].flatMap((r) =>
            [...files].map((f) => (
              <button
                key={f + r}
                type="button"
                aria-label={f + r}
                onClick={() => onSquare(f + r)}
                style={{ background: "transparent", border: 0, padding: 0, cursor: "pointer" }}
              />
            )),
          )}
        </div>
      )}
    </div>
  );
}

const mark = (sq: string, brush: string): DrawShape => ({ orig: sq as Key, brush });

type RoundProps = { onDone: (score: number, total: number) => void };

function Panel({
  no,
  total,
  score,
  children,
}: {
  no: number;
  total: number | null;
  score: number;
  children: ReactNode;
}) {
  return (
    <div className={classes.side}>
      <Text size="sm" c="dimmed">
        {total ? `${no} of ${total} · ${score} right` : `${score} solved`}
      </Text>
      {children}
    </div>
  );
}

function LooseGame({ onDone, fens }: RoundProps & { fens: string[] }) {
  const boards = useMemo(() => looseBoards(fens, 8, seeded(Date.now())), [fens]);
  const [i, setI] = useState(0);
  const [score, setScore] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [checked, setChecked] = useState(false);
  const b = boards[i];
  if (!b) return <Text>Analyse a few games first: the boards come from them.</Text>;
  const right = picked.length === b.loose.length && picked.every((s) => b.loose.includes(s));
  const shapes = checked
    ? [
        ...b.loose.map((s) => mark(s, picked.includes(s) ? "green" : "red")),
        ...picked.filter((s) => !b.loose.includes(s)).map((s) => mark(s, "yellow")),
      ]
    : picked.map((s) => mark(s, "blue"));
  return (
    <div className={classes.study}>
      <ClickBoard
        fen={b.fen}
        orientation={b.fen.split(" ")[1] === "b" ? "black" : "white"}
        shapes={shapes}
        onSquare={
          checked
            ? undefined
            : (s) => setPicked((p) => (p.includes(s) ? p.filter((x) => x !== s) : [...p, s]))
        }
      />
      <Panel no={i + 1} total={boards.length} score={score}>
        <Text className={classes.prose}>
          Click every knight, bishop, rook and queen that nothing of its own colour protects. Both
          sides count.
        </Text>
        {checked && (
          <Alert color={right ? "teal" : "red"}>
            {right
              ? "All of them."
              : `Unprotected: ${b.loose.join(", ")}. Red ones were missed, yellow ones are protected.`}
          </Alert>
        )}
        <Group>
          {!checked ? (
            <Button
              onClick={() => {
                setChecked(true);
                if (right) setScore(score + 1);
              }}
            >
              Check
            </Button>
          ) : (
            <Button
              onClick={() => {
                if (i + 1 >= boards.length) return onDone(score, boards.length);
                setI(i + 1);
                setPicked([]);
                setChecked(false);
              }}
            >
              {i + 1 < boards.length ? "Next board" : "Finish"}
            </Button>
          )}
        </Group>
      </Panel>
    </div>
  );
}

function SafeGame({ onDone, mistakes }: RoundProps & { mistakes: Mistake[] }) {
  const cards: SafeCard[] = useMemo(() => safeCards(mistakes, 10, seeded(Date.now())), [mistakes]);
  const [i, setI] = useState(0);
  const [score, setScore] = useState(0);
  const [answer, setAnswer] = useState<boolean | null>(null);
  const c = cards[i];
  if (!c)
    return <Text>This one uses your own games. Analyse a few of them on the Games tab first.</Text>;
  const m = c.mistake;
  const right = answer === c.safe;
  function pick(v: boolean) {
    if (answer !== null) return;
    setAnswer(v);
    if (v === c.safe) setScore(score + 1);
  }
  return (
    <div className={classes.study}>
      <MistakeBoard
        fen={m.fenBefore}
        orientation={m.playerColor}
        shapes={[uciToShape(c.uci, answer === null ? "blue" : c.safe ? "green" : "red")].filter(
          (s) => s !== null,
        )}
      />
      <Panel no={i + 1} total={cards.length} score={score}>
        <Text className={classes.prose} fw={550}>
          You want to play {c.san}. What can your opponent do about it?
        </Text>
        {answer === null ? (
          <Group>
            <Button variant="default" onClick={() => pick(true)}>
              It's safe
            </Button>
            <Button variant="default" onClick={() => pick(false)}>
              It's a blunder
            </Button>
          </Group>
        ) : (
          <>
            <Alert color={right ? "teal" : "red"}>
              {right ? "Right. " : "Not this time. "}
              {c.safe
                ? `${c.san} is the best move here. In the game you played ${m.playedSan}.`
                : `${c.san} loses ground to ${m.refutationLine.split(" ")[0] || "the reply"}. ${m.bestSan} was the move.`}
            </Alert>
            {!c.safe && m.refutationLine && (
              <Text c="dimmed">
                The punishment: {m.refutationLine.split(" ").slice(0, 5).join(" ")}
              </Text>
            )}
            <Group>
              <Button
                onClick={() => {
                  if (i + 1 >= cards.length) return onDone(score, cards.length);
                  setI(i + 1);
                  setAnswer(null);
                }}
              >
                {i + 1 < cards.length ? "Next" : "Finish"}
              </Button>
            </Group>
          </>
        )}
      </Panel>
    </div>
  );
}

type SprintPuzzle = { fen: string; moves: string[]; /** Index of your first move. */ first: 0 | 1 };

function SprintGame({ onDone, puzzles }: RoundProps & { puzzles: SprintPuzzle[] }) {
  const [i, setI] = useState(0);
  const [score, setScore] = useState(0);
  const [misses, setMisses] = useState(0);
  const p = puzzles[i];
  const [k, setK] = useState(0);
  const [board, setBoard] = useState<{ fen: string; uci: string | null } | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (!p) return;
    if (p.first === 0) {
      setBoard({ fen: p.fen, uci: null });
      setK(0);
      return;
    }
    const r = playUci(p.fen, p.moves[0]);
    setBoard(r ? { fen: r.fen, uci: p.moves[0] } : null);
    setK(1);
  }, [p]);

  const tried = score + misses;
  const over = !p || misses >= 3;
  useEffect(() => {
    if (over && tried > 0 && !shown) onDone(score, tried);
  }, [over, tried, score, shown, onDone]);

  if (puzzles.length === 0) return <Text>No puzzles available yet.</Text>;
  if (!p || !board) return <Loader />;

  function onMove(uci: string) {
    if (!p || !board) return;
    const r = playUci(board.fen, uci);
    if (!r) return;
    if (!sameMove(uci, p.moves[k]) && !r.mate) {
      const best = playUci(board.fen, p.moves[k]);
      setMisses((m) => m + 1);
      setShown(best?.san ?? "");
      if (best) setBoard({ fen: best.fen, uci: p.moves[k] });
      return;
    }
    setBoard({ fen: r.fen, uci });
    const reply = p.moves[k + 1];
    if (r.mate || !reply || !p.moves[k + 2]) {
      setTimeout(() => {
        if (!alive.current) return;
        setScore((s) => s + 1);
        setI((x) => x + 1);
      }, 250);
      return;
    }
    const rr = playUci(r.fen, reply);
    setTimeout(() => {
      if (!alive.current || !rr) return;
      setBoard({ fen: rr.fen, uci: reply });
      setK(k + 2);
    }, 250);
  }

  const side = p.first === 0 ? p.fen.split(" ")[1] === "w" : p.fen.split(" ")[1] === "b";
  return (
    <div className={classes.study}>
      <MistakeBoard
        key={i}
        fen={board.fen}
        orientation={side ? "white" : "black"}
        lastMove={board.uci}
        onMove={shown === null ? onMove : undefined}
      />
      <Panel no={i + 1} total={null} score={score}>
        <Text className={classes.prose} fw={550}>
          {side ? "White" : "Black"} to move and win something.
        </Text>
        <Text c="dimmed">
          {misses === 0 ? "Three misses end the round." : `${misses} of 3 misses.`}
        </Text>
        {shown !== null && (
          <>
            <Alert color="red">It was {shown}. Look at it for a moment before you go on.</Alert>
            <Group>
              <Button
                onClick={() => {
                  setShown(null);
                  if (misses < 3) setI((x) => x + 1);
                }}
              >
                {misses < 3 ? "Next" : "Finish"}
              </Button>
            </Group>
          </>
        )}
      </Panel>
    </div>
  );
}

const numbered = (sans: string[], fen: string) =>
  sans
    .map((s, k) => {
      const ply = plyOf(fen) + k;
      const no = Math.floor(ply / 2) + 1;
      return ply % 2 === 0 ? `${no}.${s}` : k === 0 ? `${no}...${s}` : s;
    })
    .join(" ");

function AheadGame({ onDone, steps }: RoundProps & { steps: BookExercise[] }) {
  const cards: AheadCard[] = useMemo(() => aheadCards(steps, 8, seeded(Date.now())), [steps]);
  const [i, setI] = useState(0);
  const [score, setScore] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const c = cards[i];
  if (!c) return <Loader />;
  const right = !!picked && c.squares.includes(picked);
  const done = picked !== null;
  const cur = at === 0 ? { fen: c.fen, uci: null } : c.after[at - 1];
  return (
    <div className={classes.study}>
      <ClickBoard
        fen={cur.fen}
        orientation={c.side}
        lastMove={cur.uci}
        shapes={done && at === 0 && picked ? [mark(picked, right ? "green" : "red")] : []}
        onSquare={
          done
            ? undefined
            : (s) => {
                setPicked(s);
                if (c.squares.includes(s)) setScore(score + 1);
              }
        }
      />
      <Panel no={i + 1} total={cards.length} score={score}>
        <Text className={classes.prose}>Imagine these moves without touching anything:</Text>
        <Text fz={20} fw={600}>
          {numbered(c.given, c.fen)}
        </Text>
        {!done ? (
          <Text className={classes.prose}>
            It is your move again. Click the square your best move goes to.
          </Text>
        ) : (
          <>
            <Alert color={right ? "teal" : "red"}>
              {right ? `Yes, ${c.answer.san}.` : `It was ${c.answer.san}.`} {c.why}
            </Alert>
            <Group>
              <Button
                onClick={() => {
                  if (i + 1 >= cards.length) return onDone(score, cards.length);
                  setI(i + 1);
                  setPicked(null);
                  setAt(0);
                }}
              >
                {i + 1 < cards.length ? "Next" : "Finish"}
              </Button>
              <Button
                variant="default"
                onClick={() => setAt((k) => (k >= c.after.length ? 0 : k + 1))}
              >
                {at >= c.after.length ? "Back to the start" : "Play it on the board"}
              </Button>
            </Group>
          </>
        )}
      </Panel>
    </div>
  );
}

const KNIGHT_ROUNDS = 8;
function KnightGame({ onDone }: RoundProps) {
  const rng = useMemo(() => seeded(Date.now()), []);
  const [i, setI] = useState(0);
  const [card, setCard] = useState<KnightCard>(() => knightCard(0, rng));
  const [path, setPath] = useState<string[]>([card.from]);
  const [score, setScore] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const here = path[path.length - 1];
  const done = here === card.to;
  const jumps = path.length - 1;
  const shapes: DrawShape[] = [
    mark(card.to, "green"),
    ...card.guarded.map((s) => mark(s, "red")),
    ...path.slice(1).map((s, k) => ({ orig: path[k] as Key, dest: s as Key, brush: "blue" })),
  ];
  function onSquare(s: string) {
    if (done || s === here) return;
    if (!knightJumps(here).includes(s)) return setNote("A knight can't jump there from here.");
    if (card.guarded.includes(s)) return setNote("A pawn guards that square.");
    if (card.pawns.includes(s)) return setNote("The pawns stay where they are. Go around them.");
    setNote(null);
    const next = [...path, s];
    setPath(next);
    if (s === card.to && next.length - 1 === card.best) setScore(score + 1);
  }
  function next() {
    if (i + 1 >= KNIGHT_ROUNDS) return onDone(score, KNIGHT_ROUNDS);
    const c = knightCard(i + 1, rng);
    setI(i + 1);
    setCard(c);
    setPath([c.from]);
    setNote(null);
  }
  const best =
    done && jumps > card.best
      ? shortestRoute(card.from, card.to, new Set([...card.guarded, ...card.pawns]))
      : null;
  return (
    <div className={classes.study}>
      <ClickBoard
        fen={knightFen(here, card.pawns)}
        orientation="white"
        shapes={shapes}
        onSquare={onSquare}
      />
      <Panel no={i + 1} total={KNIGHT_ROUNDS} score={score}>
        <Text className={classes.prose}>
          Bring the knight to {card.to}. Red squares are guarded by the pawns. The shortest way
          takes {card.best} jumps.
        </Text>
        {note && <Alert color="yellow">{note}</Alert>}
        {done && (
          <Alert color={jumps === card.best ? "teal" : "yellow"}>
            {jumps === card.best
              ? "The shortest route."
              : `${jumps} jumps. Shorter: ${best?.join(" ")}.`}
          </Alert>
        )}
        <Group>
          {done ? (
            <Button onClick={next}>{i + 1 < KNIGHT_ROUNDS ? "Next route" : "Finish"}</Button>
          ) : (
            <Button variant="default" disabled={jumps === 0} onClick={() => setPath([card.from])}>
              Start again
            </Button>
          )}
        </Group>
      </Panel>
    </div>
  );
}

const SPRINT_THEMES = [
  "mateIn1",
  "fork",
  "hangingPiece",
  "pin",
  "skewer",
  "backRankMate",
  "discoveredAttack",
];

type BookExercise = TryStep & { also: Record<number, string[]> };

/** Every exercise of the tactics and checkmate books: enough for the games without any download. */
function bookExercises(maxLevel: number): BookExercise[] {
  return allChapters()
    .filter(
      (c) => ["tactics", "checkmates", "calculation"].includes(c.track) && c.level <= maxLevel,
    )
    .flatMap((c) =>
      (loadLesson(c.id)?.steps ?? []).flatMap((s, i) =>
        s.kind === "try"
          ? [
              {
                ...s,
                also: Object.fromEntries(
                  s.solution.map((_, k) => [k, ALTERNATIVES[altKey(c.id, i, k)] ?? []]),
                ),
              },
            ]
          : [],
      ),
    );
}

function Round({ game, onDone }: { game: GameId; onDone: (score: number, total: number) => void }) {
  const selectedDb = useAtomValue(selectedPuzzleDbAtom);
  const [mistakes, setMistakes] = useState<Mistake[] | null>(null);
  const [sprint, setSprint] = useState<SprintPuzzle[] | null>(null);
  const steps = useMemo(
    () => (game === "ahead" || game === "loose" ? bookExercises(4) : []),
    [game],
  );
  const loadMistakes = game === "loose" || game === "safe";

  useEffect(() => {
    let on = true;
    if (loadMistakes)
      training
        .mistakes({ limit: 300 })
        .then((m) => on && setMistakes(m))
        .catch(() => on && setMistakes([]));
    if (game === "sprint")
      (async () => {
        const dbs = await getPuzzleDatabases().catch(() => []);
        const db = (dbs.find((d) => d.path === selectedDb) ?? dbs[0])?.path;
        let list: SprintPuzzle[] = [];
        if (db) {
          const profile = await training.puzzleProfile().catch(() => null);
          // Easy enough to see at a glance: speed comes from patterns you already know.
          const r = Math.max(500, (profile?.rating ?? 1000) - 350);
          list = (
            await training.themedPuzzles(db, SPRINT_THEMES, r - 200, r + 100, 60).catch(() => [])
          )
            .filter((p) => p.moves.length <= 4)
            .map((p) => ({ fen: p.fen, moves: p.moves, first: 1 as const }));
        }
        if (list.length < 10)
          list = mix(bookExercises(2), seeded(Date.now())).map((s) => ({
            fen: s.fen,
            moves: s.solution.map((p) => p.uci),
            first: 0 as const,
          }));
        if (on) setSprint(list);
      })();
    return () => {
      on = false;
    };
  }, [game, loadMistakes, selectedDb]);

  const fens = useMemo(() => {
    const own = (mistakes ?? []).map((m) => m.fenBefore);
    return own.length >= 20 ? own : [...own, ...steps.map((s) => s.fen)];
  }, [mistakes, steps]);

  if (loadMistakes && !mistakes) return <Loader />;
  if (game === "loose") return <LooseGame onDone={onDone} fens={fens} />;
  if (game === "safe") return <SafeGame onDone={onDone} mistakes={mistakes ?? []} />;
  if (game === "ahead") return <AheadGame onDone={onDone} steps={steps} />;
  if (game === "knight") return <KnightGame onDone={onDone} />;
  return sprint ? <SprintGame onDone={onDone} puzzles={sprint} /> : <Loader />;
}

export default function TrainersPage({
  initial,
  weakTags = [],
  onPick,
  onExit,
}: {
  initial?: GameId | null;
  /** Open a game on a page of its own instead of here. */
  onPick?: (g: GameId) => void;
  weakTags?: string[];
  onExit?: () => void;
}) {
  const [bests, setBests] = useState<GameBest[]>([]);
  const [game, setGame] = useState<GameId | null>(initial ?? null);
  const [round, setRound] = useState(0);
  const [result, setResult] = useState<{ score: number; total: number; record: boolean } | null>(
    null,
  );
  const reload = useCallback(() => {
    training
      .gameBests()
      .then(setBests)
      .catch(() => {});
  }, []);
  useEffect(reload, [reload]);

  const bestOf = (id: string) => bests.find((b) => b.game === id);
  const done = useCallback(
    (score: number, total: number) => {
      const old = bests.find((b) => b.game === game);
      setResult({ score, total, record: !!old && score > old.best });
      if (game)
        training
          .recordScore({ game, score, total })
          .then(reload)
          .catch(() => {});
    },
    [bests, game, reload],
  );
  const info: GameInfo | undefined = TRAINERS.find((t) => t.id === game);
  const leave = () => {
    setGame(null);
    setResult(null);
    onExit?.();
  };

  if (info && result) {
    const best = bestOf(info.id);
    return (
      <Stack gap="lg">
        <PageHeader title={info.title} onBack={leave} backLabel="Practice" />
        <Text fz={30} fw={650}>
          {result.score} of {result.total}
        </Text>
        <Text c="dimmed">
          {result.record
            ? "Your best round so far."
            : best && best.best > result.score
              ? `Your best is ${best.best}.`
              : "A good base to build on."}
        </Text>
        <Group>
          <Button
            onClick={() => {
              setResult(null);
              setRound((r) => r + 1);
            }}
          >
            Play again
          </Button>
          <Button variant="default" onClick={leave}>
            Done
          </Button>
        </Group>
      </Stack>
    );
  }
  if (info)
    return (
      <Stack gap="lg">
        <PageHeader title={info.title} text={info.how} onBack={leave} backLabel="Practice" />
        <Round key={round} game={info.id} onDone={done} />
      </Stack>
    );

  const next = suggestGame(weakTags, Object.fromEntries(bests.map((b) => [b.game, b.rounds])));
  return (
    <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="md">
      {[...TRAINERS]
        .sort((a, b) => Number(b.id === next) - Number(a.id === next))
        .map((t) => {
          const b = bestOf(t.id);
          return (
            <UnstyledButton
              key={t.id}
              className={classes.tile}
              data-testid={`trainer-${t.id}`}
              onClick={() => (onPick ?? setGame)(t.id)}
            >
              <Group wrap="nowrap" align="center" gap="md">
                <Piece name={PIECES[t.id]} />
                <Stack gap={4}>
                  <Text c={t.id === next ? "var(--mantine-primary-color-light-color)" : "dimmed"}>
                    {t.id === next ? `Best for you now · ${t.skill}` : t.skill}
                  </Text>
                  <Text fw={500} fz={20}>
                    {t.title}
                  </Text>
                  <Text c="dimmed" lh={1.4}>
                    {t.how}
                  </Text>
                  {b && (
                    <Text size="sm">
                      Best {b.best} {t.unit} · {b.accuracy}% this month
                    </Text>
                  )}
                </Stack>
              </Group>
            </UnstyledButton>
          );
        })}
    </SimpleGrid>
  );
}
