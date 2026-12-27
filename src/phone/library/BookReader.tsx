// A playable book: tap any move or diagram in the text and it is on the board. "Find the moves"
// hides the text ahead and lets you play the main line yourself.
import { Button, Group, Loader, NativeSelect, Progress, Text, Title } from "@mantine/core";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sameMove } from "@/components/coach/drillLogic";
import { MistakeBoard } from "@/components/coach/MistakeBoard";
import coach from "@/components/coach/Coach.module.css";
import { BackButton } from "@/components/coach/ui";
import { positionFromFen } from "@/utils/chessops";
import {
  type Block,
  type BookChapter,
  exercises,
  type Line,
  lineTo,
  replay,
  type StudyBook,
} from "./book";
import { type OwnBook, reading, saveReading, type Topic } from "./data";
import { loadFile } from "./files";
import { CAPABLANCA, loadCapablanca, topicOf } from "./shelf";
import classes from "./Library.module.css";
import { MiniBoard } from "./MiniBoard";
import StudyBoard from "./StudyBoard";

const BlockView = memo(function BlockView({
  c,
  b,
  active,
  onPick,
}: {
  c: BookChapter;
  b: Block;
  /** The move or start position on the board, when it is in this block. */
  active: number | null;
  onPick: (ref: number) => void;
}) {
  if (b[0] === "d") {
    const fen = replay(lineTo(c, b[1])).fen;
    return (
      <button
        type="button"
        className={classes.diagram}
        data-active={active === b[1] || undefined}
        aria-label="Put this position on the board"
        onClick={() => onPick(b[1])}
      >
        <MiniBoard fen={fen} side={c.side} />
      </button>
    );
  }
  return (
    <p className={b[0] === "c" ? classes.centred : b[0] === "m" ? classes.moveRow : undefined}>
      {b[1].map((x, i) =>
        typeof x === "string" ? (
          x
        ) : (
          <button
            key={i}
            type="button"
            className={classes.mv}
            data-active={active === x[0] || undefined}
            onClick={() => onPick(x[0])}
          >
            {x[1]}
          </button>
        ),
      )}
    </p>
  );
});

const holds = (b: Block, ref: number) =>
  b[0] === "d" ? b[1] === ref : b[1].some((x) => typeof x !== "string" && x[0] === ref);

function Text_({
  c,
  upTo,
  active,
  onPick,
}: {
  c: BookChapter;
  upTo?: number;
  active: number | null;
  onPick: (ref: number) => void;
}) {
  return (
    <div className={classes.text}>
      {c.blocks.slice(0, upTo).map((b, i) => (
        <BlockView
          key={i}
          c={c}
          b={b}
          active={active !== null && holds(b, active) ? active : null}
          onPick={onPick}
        />
      ))}
    </div>
  );
}

/** Play the book's main line from memory. The text appears as you reach it. */
function FindMoves({ c, onExit }: { c: BookChapter; onExit: () => void }) {
  const sets = useMemo(() => exercises(c), [c]);
  const [set, setSet] = useState(0);
  const [at, setAt] = useState(0);
  const [side, setSide] = useState(c.side);
  const [note, setNote] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [score, setScore] = useState({ right: 0, asked: 0 });
  const [boardKey, setBoardKey] = useState(0);
  const end = useRef<HTMLDivElement>(null);
  const { root, moves } = sets[set];
  const ucis = moves.map((n) => c.nodes[n][2]);
  const { fen } = replay({ start: c.roots[root], moves: ucis, at });
  const [pos] = positionFromFen(fen);
  const done = at >= moves.length;
  const yours = !done && pos?.turn === side;

  useEffect(() => {
    if (done || yours) return;
    const t = setTimeout(() => setAt((k) => k + 1), 600);
    return () => clearTimeout(t);
  }, [done, yours, at]);

  // The text up to the next move you have to find.
  const next = done ? sets[set + 1] : { root, moves: moves.slice(at) };
  const hidden = next
    ? c.blocks.findIndex(
        (b, i) =>
          holds(b, next.moves[0]) &&
          // The first diagram of an exercise is shown, its text is not.
          (b[0] !== "d" || i > 0),
      )
    : -1;
  const upTo = hidden < 0 ? undefined : hidden;
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [upTo]);

  const count = (right: boolean) =>
    setScore((s) => ({ right: s.right + Number(right), asked: s.asked + 1 }));
  function play(uci: string) {
    if (sameMove(uci, ucis[at])) {
      count(tries === 0);
      setNote(`${c.nodes[moves[at]][3]} is the move.`);
      setTries(0);
      setAt(at + 1);
    } else {
      setTries(tries + 1);
      setNote("The book plays something else. Look again, or see the move.");
      setBoardKey((k) => k + 1);
    }
  }
  const start = (n: number) => {
    setSet(n);
    setAt(0);
    setNote(null);
    setTries(0);
  };

  return (
    <div className={classes.reader} data-follow>
      <div className={classes.board}>
        <div className={classes.boardBox}>
          <MistakeBoard
            key={`${set}-${boardKey}`}
            fen={fen}
            orientation={side}
            onMove={yours ? play : undefined}
            lastMove={at > 0 ? ucis[at - 1] : null}
          />
        </div>
        <Text fw={500} aria-live="polite">
          {done
            ? `End of this line. You found ${score.right} of ${score.asked} at the first try.`
            : (note ?? `Find ${side === "white" ? "White" : "Black"}'s move.`)}
        </Text>
        <Group gap="xs">
          {!done && yours && (
            <Button
              variant="default"
              onClick={() => {
                if (tries === 0) count(false);
                setNote(`The book plays ${c.nodes[moves[at]][3]}.`);
                setTries(0);
                setAt(at + 1);
              }}
            >
              Show the move
            </Button>
          )}
          {done && set + 1 < sets.length && (
            <Button onClick={() => start(set + 1)}>Next position</Button>
          )}
          {at === 0 && (
            <Button variant="subtle" onClick={() => setSide(side === "white" ? "black" : "white")}>
              Play {side === "white" ? "Black" : "White"} instead
            </Button>
          )}
          {done && (
            <Button variant="default" onClick={() => start(set)}>
              Again
            </Button>
          )}
          <Button variant="subtle" color="gray" onClick={onExit}>
            Back to reading
          </Button>
        </Group>
        {sets.length > 1 && (
          <Text size="sm" c="dimmed">
            Position {set + 1} of {sets.length}
          </Text>
        )}
      </div>
      <div className={`${classes.page} ${coach.leaf}`}>
        <Text_ c={c} upTo={upTo} active={null} onPick={() => {}} />
        <div ref={end}>
          {upTo !== undefined && <Text c="dimmed">The text goes on when you find the move.</Text>}
        </div>
      </div>
    </div>
  );
}

function ChapterView({
  book,
  no,
  topic,
  onNext,
  onDone,
}: {
  book: StudyBook;
  no: number;
  topic: Topic;
  onNext: (() => void) | null;
  onDone: () => void;
}) {
  const c = book.chapters[no];
  const [ref, setRef] = useState<number>(-1);
  const [line, setLine] = useState<Line>(() =>
    c.roots.length ? lineTo(c, -1) : { start: "8/8/8/8/8/8/8/8 w - - 0 1", moves: [], at: 0 },
  );
  const [side, setSide] = useState(c.side);
  const [finding, setFinding] = useState(false);
  const canFind = useMemo(() => exercises(c).length > 0, [c]);
  const onPick = useCallback(
    (r: number) => {
      setRef(r);
      setLine(lineTo(c, r));
    },
    [c],
  );

  // Stepping on the board marks the same move in the text.
  const onLine = (l: Line) => {
    setLine(l);
    let at = -1;
    const root = c.roots.indexOf(l.start);
    for (const uci of l.moves.slice(0, l.at)) {
      const next = c.nodes.findIndex((n) => n[0] === at && n[1] === root && n[2] === uci);
      if (next < 0) return setRef(Number.NaN);
      at = next;
    }
    setRef(at < 0 ? -1 - root : at);
  };

  if (finding) return <FindMoves c={c} onExit={() => setFinding(false)} />;
  return (
    <div className={classes.reader} data-follow>
      <div className={classes.board}>
        <StudyBoard
          line={line}
          onLine={onLine}
          side={side}
          onSide={setSide}
          topic={topic}
          title={c.title}
          source={{ book: book.id, at: no, label: `${book.title}: ${c.title}` }}
        />
      </div>
      <div className={`${classes.page} ${coach.leaf}`}>
        <Group justify="space-between" align="flex-start" mb="md">
          <Title order={2} fz={28} style={{ flex: "1 1 240px" }}>
            {c.title}
          </Title>
          {canFind && (
            <Button variant="light" onClick={() => setFinding(true)}>
              Find the moves yourself
            </Button>
          )}
        </Group>
        <Text_ c={c} active={ref} onPick={onPick} />
        <Group mt="lg">
          <Button
            onClick={() => {
              onDone();
              onNext?.();
            }}
          >
            {onNext ? "Done, next chapter" : "Done"}
          </Button>
        </Group>
      </div>
    </div>
  );
}

export default function BookReader({
  id,
  own,
  at,
  onBack,
}: {
  id: string;
  /** Your own PGN file; otherwise the book that comes with the app. */
  own?: OwnBook;
  at?: number;
  onBack: () => void;
}) {
  const [book, setBook] = useState<StudyBook | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [no, setNo] = useState<number | null>(at ?? null);
  const [done, setDone] = useState<number[]>(() => reading(id)?.done ?? []);
  const top = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    const load = own
      ? Promise.all([loadFile(own.id, own.asset), import("./book")]).then(([data, m]) =>
          m.bookFromPgn(own.id, own.title, new TextDecoder().decode(data)),
        )
      : loadCapablanca();
    load.then(
      (b) => live && setBook(b),
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [own]);

  const open = (n: number, finished = done) => {
    if (!book) return;
    setNo(n);
    top.current?.scrollIntoView();
    void saveReading({
      id,
      at: n,
      label: book.chapters[n].title,
      title: book.title,
      of: book.chapters.length,
      done: finished,
    });
  };

  if (error)
    return (
      <div>
        <BackButton label="Learn" onClick={onBack} />
        <Text>{error}</Text>
      </div>
    );
  if (!book) return <Loader />;
  if (!book.chapters.length)
    return (
      <div>
        <BackButton label="Learn" onClick={onBack} />
        <Text>No games were found in this file.</Text>
      </div>
    );
  const last = reading(id)?.at;
  const parts = [...new Set(book.chapters.map((c) => c.part ?? ""))];
  const last_ = last !== undefined && last < book.chapters.length ? last : null;

  if (no !== null && book.chapters[no])
    return (
      <div ref={top}>
        <Group justify="space-between" mb="sm" wrap="nowrap">
          <BackButton label={book.title} onClick={() => setNo(null)} />
          <NativeSelect
            aria-label="Chapter"
            value={no}
            maw={340}
            onChange={(e) => open(Number(e.currentTarget.value))}
          >
            {book.chapters.map((c, i) => (
              <option key={i} value={i}>
                {done.includes(i) ? "✓ " : ""}
                {c.title}
              </option>
            ))}
          </NativeSelect>
        </Group>
        <ChapterView
          key={no}
          book={book}
          no={no}
          topic={topicOf(id, book.chapters[no])}
          onDone={() => {
            const all = [...new Set([...done, no])];
            setDone(all);
            if (no + 1 < book.chapters.length) open(no + 1, all);
            else {
              open(no, all);
              setNo(null);
            }
          }}
          onNext={no + 1 < book.chapters.length ? () => {} : null}
        />
      </div>
    );
  return (
    <div>
      <BackButton label="Learn" onClick={onBack} />
      <div className={coach.leaf}>
        <Group justify="space-between" align="flex-start" mb="md">
          <div style={{ flex: "1 1 300px" }}>
            <Title order={2} fz={32}>
              {book.title}
            </Title>
            {book.author && (
              <Text>
                {book.author}
                {book.year ? `, ${book.year}` : ""}
              </Text>
            )}
          </div>
          <Button size="md" onClick={() => open(last_ ?? 0)}>
            {last_ !== null ? `Continue: ${book.chapters[last_].title}` : "Start reading"}
          </Button>
        </Group>
        {done.length > 0 && (
          <Progress
            value={(100 * done.length) / book.chapters.length}
            mb="md"
            aria-label={`${done.length} of ${book.chapters.length} chapters read`}
          />
        )}
        {parts.map((part) => (
          <div key={part} className={coach.part}>
            {part && (
              <Title order={3} fz={20} fw={500} mb={6}>
                {part}
              </Title>
            )}
            {book.chapters.map((c, i) =>
              (c.part ?? "") === part ? (
                <button
                  key={i}
                  type="button"
                  className={coach.row}
                  style={{
                    background: "none",
                    font: "inherit",
                    color: "inherit",
                    borderWidth: "1px 0 0",
                    cursor: "pointer",
                  }}
                  onClick={() => open(i)}
                >
                  <span style={{ flex: 1 }}>{c.title}</span>
                  {done.includes(i) && <Text c="dimmed">Read</Text>}
                </button>
              ) : null,
            )}
          </div>
        ))}
        {book.note && (
          <Text size="sm" c="dimmed" mt="lg">
            {book.note}
            {id === CAPABLANCA.id &&
              " Where the text names a square the old way, count from the side whose move it is: K 4 is e4 for White and e5 for Black. Kt is a knight, and Q R is the rook on the queen's side."}
          </Text>
        )}
      </div>
    </div>
  );
}
