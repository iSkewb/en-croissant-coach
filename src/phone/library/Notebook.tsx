// The notebook: everything you want to keep, sorted by topic, with the positions coming back
// for review until they stick.
import {
  Button,
  Group,
  Loader,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  UnstyledButton,
} from "@mantine/core";
import { IconSearch } from "@tabler/icons-react";
import { INITIAL_FEN, makeFen, parseFen } from "chessops/fen";
import { useEffect, useMemo, useState } from "react";
import coach from "@/components/coach/Coach.module.css";
import { sameMove } from "@/components/coach/drillLogic";
import { allChapters, bookOf, type LessonInfo } from "@/components/coach/learn/catalog";
import {
  guideInfos,
  type LearnData,
  loadLearnData,
  StageMark,
} from "@/components/coach/learn/LearnPage";
import { MistakeBoard } from "@/components/coach/MistakeBoard";
import { BackButton, PageHeader, Piece, SectionTitle } from "@/components/coach/ui";
import { bookFromPgn, type Line, lineTo, replay, type StudyBook } from "./book";
import {
  dueNotes,
  type Note,
  notes,
  reading,
  removeNote,
  reviewed,
  saveNote,
  type Topic,
  TOPICS,
  useStore,
} from "./data";
import type { Place } from "./Library";
import classes from "./Library.module.css";
import { MiniBoard } from "./MiniBoard";
import NoteForm from "./NoteForm";
import { CAPABLANCA, loadCapablanca, topicOf } from "./shelf";
import StudyBoard from "./StudyBoard";

const TOPIC_TRACKS: Record<Topic, string[]> = {
  Openings: ["openings"],
  Tactics: ["tactics", "checkmates", "calculation", "attack"],
  Middlegame: ["pawns", "pieces", "planning", "defence", "games"],
  Endgames: ["endgames"],
  "My games": [],
  General: ["foundations"],
};
const TOPIC_PIECE: Record<Topic, string> = {
  Openings: "knight-white",
  Tactics: "queen-white",
  Middlegame: "rook-white",
  Endgames: "king-white",
  "My games": "pawn-white",
  General: "bishop-white",
};

type Go = { onLesson: (id: string) => void; onBook: (p: Place) => void };

function NoteRow({ n, onOpen }: { n: Note; onOpen: () => void }) {
  return (
    <UnstyledButton className={coach.row} onClick={onOpen}>
      {n.fen && (
        <span style={{ width: 84, flex: "none" }}>
          <MiniBoard fen={n.fen} side={n.side} />
        </span>
      )}
      <span style={{ flex: 1, minWidth: 0 }}>
        <Text fw={550}>{n.title}</Text>
        <Text size="sm" c="dimmed" lineClamp={2}>
          {n.text || n.source?.label}
        </Text>
      </span>
    </UnstyledButton>
  );
}

function NotePage({ n, onBack, go }: { n: Note; onBack: () => void; go: Go }) {
  const [edit, setEdit] = useState(false);
  const [remove, setRemove] = useState(false);
  const [side, setSide] = useState(n.side);
  const [line, setLine] = useState<Line>({
    start: n.fen ?? INITIAL_FEN,
    moves: n.answer ? [n.answer] : [],
    at: 0,
  });
  return (
    <div>
      <BackButton label="Notebook" onClick={onBack} />
      <div
        className={classes.reader}
        style={n.fen ? undefined : { gridTemplateColumns: "minmax(0, 720px)" }}
      >
        {n.fen && (
          <div className={classes.board}>
            <StudyBoard
              line={line}
              onLine={setLine}
              side={side}
              onSide={setSide}
              topic={n.topic}
              title={n.title}
              source={n.source}
            />
          </div>
        )}
        <div className={coach.leaf}>
          {edit ? (
            <NoteForm start={n} onDone={() => setEdit(false)} />
          ) : (
            <>
              <Text c="dimmed">{n.topic}</Text>
              <Text fz={26} fw={500} mb="sm">
                {n.title}
              </Text>
              {n.text && (
                <Text fz={18} style={{ whiteSpace: "pre-wrap" }}>
                  {n.text}
                </Text>
              )}
              {n.due && (
                <Text c="dimmed" mt="md">
                  Next review:{" "}
                  {new Date(`${n.due}T12:00`).toLocaleDateString(undefined, {
                    day: "numeric",
                    month: "long",
                  })}
                </Text>
              )}
              {remove ? (
                <Group mt="lg" gap="xs">
                  <Text>Delete this note?</Text>
                  <Button
                    color="red"
                    onClick={() => {
                      void removeNote(n);
                      onBack();
                    }}
                  >
                    Delete
                  </Button>
                  <Button variant="default" onClick={() => setRemove(false)}>
                    Keep
                  </Button>
                </Group>
              ) : (
                <Group mt="lg" gap="xs">
                  {n.source && (
                    <Button
                      variant="light"
                      onClick={() => go.onBook({ id: n.source!.book, at: n.source!.at })}
                    >
                      Open in the book
                    </Button>
                  )}
                  <Button variant="default" onClick={() => setEdit(true)}>
                    Edit
                  </Button>
                  <Button variant="subtle" color="gray" onClick={() => setRemove(true)}>
                    Delete
                  </Button>
                </Group>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Review({ onBack }: { onBack: () => void }) {
  const [queue] = useState(dueNotes);
  const [i, setI] = useState(0);
  const [missed, setMissed] = useState(false);
  const [solved, setSolved] = useState(false);
  const [tries, setTries] = useState(0);
  const [clean, setClean] = useState(0);
  const n = queue[i];
  if (!n)
    return (
      <Stack align="flex-start">
        <PageHeader
          title="Review finished"
          text={`${clean} of ${queue.length} found at the first try. The ones you missed come back tomorrow.`}
        />
        <Button onClick={onBack}>Back to the notebook</Button>
      </Stack>
    );
  const san = replay({ start: n.fen!, moves: [n.answer!], at: 1 });
  const finish = (ok: boolean) => {
    setSolved(true);
    if (ok) setClean(clean + 1);
    void saveNote(reviewed(n, ok));
  };
  return (
    <div>
      <BackButton label="Notebook" onClick={onBack} />
      <div className={classes.reader}>
        <div className={classes.board}>
          <div className={classes.boardBox}>
            <MistakeBoard
              key={`${n.id}-${tries}`}
              fen={solved ? san.fen : n.fen!}
              orientation={n.side}
              lastMove={solved ? n.answer : null}
              onMove={
                solved
                  ? undefined
                  : (uci) => {
                      if (sameMove(uci, n.answer!)) finish(!missed);
                      else {
                        setMissed(true);
                        setTries(tries + 1);
                      }
                    }
              }
            />
          </div>
        </div>
        <div className={coach.leaf}>
          <Text c="dimmed">
            {i + 1} of {queue.length}
          </Text>
          <Text fz={26} fw={500} mb="sm" aria-live="polite">
            {solved
              ? `${san.san[0]} is the move.`
              : missed
                ? "Not the move you noted. Look again."
                : `Find the move for ${n.fen!.split(" ")[1] === "b" ? "Black" : "White"}.`}
          </Text>
          {solved ? (
            <>
              <Text fw={550}>{n.title}</Text>
              <Text style={{ whiteSpace: "pre-wrap" }}>{n.text}</Text>
              <Button
                mt="lg"
                onClick={() => {
                  setI(i + 1);
                  setSolved(false);
                  setMissed(false);
                }}
              >
                Next
              </Button>
            </>
          ) : (
            <Button variant="default" onClick={() => finish(false)}>
              Show the move
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/** An empty board: set up or paste anything, then analyse, ask and save. */
function FreeBoard({ onBack }: { onBack: () => void }) {
  const [line, setLine] = useState<Line>({ start: INITIAL_FEN, moves: [], at: 0 });
  const [side, setSide] = useState<"white" | "black">("white");
  const [text, setText] = useState("");
  const [bad, setBad] = useState(false);
  function load() {
    const fen = parseFen(text.trim());
    if (fen.isOk) {
      setLine({ start: makeFen(fen.value), moves: [], at: 0 });
      setSide(fen.value.turn);
      setText("");
      setBad(false);
      return;
    }
    const game = bookFromPgn("paste", "Game", text).chapters.find((c) => c.nodes.length > 0);
    if (game) {
      const l = lineTo(game, 0);
      setLine({ ...l, at: 0 });
      setText("");
    }
    setBad(!game);
  }
  return (
    <div>
      <BackButton label="Notebook" onClick={onBack} />
      <div className={classes.reader}>
        <div className={classes.board}>
          <StudyBoard
            line={line}
            onLine={setLine}
            side={side}
            onSide={setSide}
            topic="My games"
            title=""
            source={null}
            onFix={(fen) => setLine({ start: fen, moves: [], at: 0 })}
          />
        </div>
        <Stack gap="sm">
          <Text fz={26} fw={500}>
            Analysis board
          </Text>
          <Text>
            Play moves, set up a position with the pencil, or paste a game from Chess.com or
            Lichess.
          </Text>
          <Textarea
            label="PGN or FEN"
            autosize
            minRows={4}
            maxRows={10}
            value={text}
            onChange={(e) => setText(e.currentTarget.value)}
            error={bad && "No game or position was found in that."}
          />
          <div>
            <Button disabled={!text.trim()} onClick={load}>
              Put it on the board
            </Button>
          </div>
        </Stack>
      </div>
    </div>
  );
}

/** Notes, lessons and book chapters that mention something. */
function Found({
  q,
  book,
  data,
  onNote,
  go,
}: {
  q: string;
  book: StudyBook | null;
  data: LearnData;
  onNote: (id: string) => void;
  go: Go;
}) {
  const has = (s: string) => s.toLowerCase().includes(q);
  const mine = notes().filter((n) =>
    has(`${n.title} ${n.text} ${n.topic} ${n.source?.label ?? ""}`),
  );
  const lessons = [...allChapters(), ...guideInfos()].filter((c) => has(`${c.title} ${c.why}`));
  const chapters = (book?.chapters ?? []).flatMap((c, i) =>
    has(
      `${c.title} ${c.blocks.map((b) => (b[0] === "d" ? "" : b[1].map((x) => (typeof x === "string" ? x : x[1])).join(""))).join(" ")}`,
    )
      ? [{ c, i }]
      : [],
  );
  if (!mine.length && !lessons.length && !chapters.length)
    return <Text c="dimmed">Nothing mentions that yet.</Text>;
  return (
    <div className={coach.leaf}>
      {mine.length > 0 && (
        <div className={coach.part}>
          <SectionTitle>Notes</SectionTitle>
          {mine.map((n) => (
            <NoteRow key={n.id} n={n} onOpen={() => onNote(n.id)} />
          ))}
        </div>
      )}
      {lessons.length > 0 && (
        <div className={coach.part}>
          <SectionTitle>Lessons</SectionTitle>
          {lessons.slice(0, 12).map((c) => (
            <LessonRow key={c.id} c={c} data={data} go={go} />
          ))}
        </div>
      )}
      {chapters.length > 0 && (
        <div className={coach.part}>
          <SectionTitle>{CAPABLANCA.title}</SectionTitle>
          {chapters.slice(0, 12).map(({ c, i }) => (
            <UnstyledButton
              key={i}
              className={coach.row}
              onClick={() => go.onBook({ id: CAPABLANCA.id, at: i })}
            >
              {c.title}
            </UnstyledButton>
          ))}
        </div>
      )}
    </div>
  );
}

function LessonRow({ c, data, go }: { c: LessonInfo; data: LearnData; go: Go }) {
  return (
    <UnstyledButton className={coach.row} onClick={() => go.onLesson(c.id)}>
      <span style={{ flex: 1, minWidth: 0 }}>
        <Text fw={550}>{c.title}</Text>
        <Text size="sm" c="dimmed">
          {bookOf(c.track).title}
        </Text>
      </span>
      <StageMark p={data.map.get(c.id)} today={data.today} />
    </UnstyledButton>
  );
}

function TopicPage({
  topic,
  book,
  data,
  onBack,
  onNote,
  onWrite,
  go,
}: {
  topic: Topic;
  book: StudyBook | null;
  data: LearnData;
  onBack: () => void;
  onNote: (id: string) => void;
  onWrite: () => void;
  go: Go;
}) {
  const mine = notes().filter((n) => n.topic === topic);
  const lessons = [...allChapters(), ...guideInfos()].filter(
    (c) => TOPIC_TRACKS[topic].includes(c.track) && data.map.has(c.id),
  );
  const done = reading(CAPABLANCA.id)?.done ?? [];
  const read = (book?.chapters ?? []).flatMap((c, i) =>
    done.includes(i) && topicOf(CAPABLANCA.id, c) === topic ? [{ c, i }] : [],
  );
  return (
    <Stack gap="lg">
      <PageHeader
        title={topic}
        onBack={onBack}
        backLabel="Notebook"
        right={<Button onClick={onWrite}>Write a note</Button>}
      />
      <div className={coach.leaf}>
        <div className={coach.part}>
          <SectionTitle>Notes</SectionTitle>
          {mine.length === 0 && (
            <Text c="dimmed">Nothing yet. Press Save under any board to keep a position here.</Text>
          )}
          {mine.map((n) => (
            <NoteRow key={n.id} n={n} onOpen={() => onNote(n.id)} />
          ))}
        </div>
        {(lessons.length > 0 || read.length > 0) && (
          <div className={coach.part}>
            <SectionTitle>What you have studied</SectionTitle>
            {lessons.map((c) => (
              <LessonRow key={c.id} c={c} data={data} go={go} />
            ))}
            {read.map(({ c, i }) => (
              <UnstyledButton
                key={i}
                className={coach.row}
                onClick={() => go.onBook({ id: CAPABLANCA.id, at: i })}
              >
                <span>
                  <Text fw={550}>{c.title}</Text>
                  <Text size="sm" c="dimmed">
                    {CAPABLANCA.title}
                  </Text>
                </span>
              </UnstyledButton>
            ))}
          </div>
        )}
      </div>
    </Stack>
  );
}

type View =
  | { at: "review" }
  | { at: "board" }
  | { at: "write"; topic: Topic }
  | { at: "topic"; topic: Topic }
  | { at: "note"; id: string; from: Topic | null };

export default function Notebook({ review, ...go }: Go & { review?: boolean }) {
  useStore();
  const [view, setView] = useState<View | null>(review ? { at: "review" } : null);
  const [query, setQuery] = useState("");
  const [data, setData] = useState<LearnData | null>(null);
  const [book, setBook] = useState<StudyBook | null>(null);
  useEffect(() => {
    void loadLearnData().then(setData);
    loadCapablanca().then(setBook, () => {});
  }, []);
  const studied = useMemo(() => {
    const list = data ? [...allChapters(), ...guideInfos()].filter((c) => data.map.has(c.id)) : [];
    return (t: Topic) => list.filter((c) => TOPIC_TRACKS[t].includes(c.track)).length;
  }, [data]);
  if (!data) return <Loader />;

  const all = notes();
  const openNote = (id: string, from: Topic | null = null) => setView({ at: "note", id, from });
  if (view?.at === "review") return <Review onBack={() => setView(null)} />;
  if (view?.at === "board") return <FreeBoard onBack={() => setView(null)} />;
  if (view?.at === "write")
    return (
      <Stack maw={640}>
        <PageHeader title="New note" onBack={() => setView(null)} backLabel="Notebook" />
        <NoteForm start={{ topic: view.topic }} onDone={() => setView(null)} />
      </Stack>
    );
  if (view?.at === "topic")
    return (
      <TopicPage
        topic={view.topic}
        book={book}
        data={data}
        onBack={() => setView(null)}
        onNote={(id) => openNote(id, view.topic)}
        onWrite={() => setView({ at: "write", topic: view.topic })}
        go={go}
      />
    );
  const note = view?.at === "note" ? all.find((n) => n.id === view.id) : undefined;
  if (view?.at === "note" && note)
    return (
      <NotePage
        key={note.id}
        n={note}
        onBack={() => setView(view.from ? { at: "topic", topic: view.from } : null)}
        go={go}
      />
    );

  const q = query.trim().toLowerCase();
  const due = dueNotes().length;
  return (
    <Stack gap={28}>
      <PageHeader
        title="Notebook"
        right={
          <TextInput
            placeholder="Search everything"
            aria-label="Search notes, lessons and books"
            leftSection={<IconSearch size={16} />}
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
            w={260}
            maw="100%"
          />
        }
      />
      {q ? (
        <Found q={q} book={book} data={data} onNote={openNote} go={go} />
      ) : (
        <>
          <Group gap="xs">
            {due > 0 && (
              <Button size="md" onClick={() => setView({ at: "review" })}>
                Review {due} {due === 1 ? "position" : "positions"}
              </Button>
            )}
            <Button
              size="md"
              variant="default"
              onClick={() => setView({ at: "write", topic: "General" })}
            >
              Write a note
            </Button>
            <Button size="md" variant="default" onClick={() => setView({ at: "board" })}>
              Analysis board
            </Button>
          </Group>
          <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="md">
            {TOPICS.map((t) => {
              const mine = all.filter((n) => n.topic === t).length;
              const known = studied(t);
              return (
                <UnstyledButton
                  key={t}
                  className={coach.tile}
                  onClick={() => setView({ at: "topic", topic: t })}
                >
                  <Group wrap="nowrap" gap="md">
                    <Piece name={TOPIC_PIECE[t]} />
                    <div>
                      <Text fw={500} fz={20}>
                        {t}
                      </Text>
                      <Text c="dimmed">
                        {mine} {mine === 1 ? "note" : "notes"}
                        {known > 0 && `, ${known} ${known === 1 ? "lesson" : "lessons"} studied`}
                      </Text>
                    </div>
                  </Group>
                </UnstyledButton>
              );
            })}
          </SimpleGrid>
          {all.length > 0 && (
            <div className={coach.leaf}>
              <SectionTitle>Latest notes</SectionTitle>
              {all.slice(0, 6).map((n) => (
                <NoteRow key={n.id} n={n} onOpen={() => openNote(n.id)} />
              ))}
            </div>
          )}
        </>
      )}
    </Stack>
  );
}
