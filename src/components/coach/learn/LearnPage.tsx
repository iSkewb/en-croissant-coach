// Learn: the library. Books → chapters → reader, and the opening guides with every named line.
import {
  Badge,
  Button,
  Group,
  Loader,
  Stack,
  Text,
  TextInput,
  Title,
  UnstyledButton,
} from "@mantine/core";
import { IconCheck, IconSearch } from "@tabler/icons-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { PHONE } from "@/utils/platform";
import { type LessonProgress, tagLabel, training } from "@/utils/training";
import classes from "../Coach.module.css";
import { tzOffsetMinutes } from "../lesson/settings";
import { toChessComRapid } from "../playLogic";
import { BackButton, PageHeader, SectionTitle } from "../ui";
import {
  allChapters,
  BOOKS,
  bookOf,
  type LessonInfo,
  LEVEL_LABELS,
  LEVEL_RATINGS,
  levelForRating,
  loadLesson,
  openingGuides,
  OPENINGS_BOOK,
} from "./catalog";
import { BookShelf, Cover } from "./BookArt";
import LessonReader from "./LessonReader";
import {
  bookProgress,
  isDue,
  type ProgressMap,
  progressMap,
  STAGES,
  suggestLesson,
  type Suggestion,
} from "./mastery";
import OpeningIndex from "./OpeningIndex";

/** Books of your own, in the browser version. */
const LibraryShelf =
  import.meta.env.VITE_PHONE === "1"
    ? lazy(() => import("@/phone/library/Library").then((m) => ({ default: m.LibraryShelf })))
    : null;
const LibraryBook =
  import.meta.env.VITE_PHONE === "1"
    ? lazy(() => import("@/phone/library/Library").then((m) => ({ default: m.LibraryBook })))
    : null;
/** A place in one of them: a chapter or a page. */
export type Place = { id: string; at?: number };

export type LearnData = {
  map: ProgressMap;
  today: string;
  /** 1–6, from your rating. */
  level: number;
  weakTags: string[];
};

const CONTEXT_TAGS = new Set([
  "was_winning",
  "was_losing",
  "time_pressure",
  "rushed",
  "positional",
]);

/** Everything the library needs to know about you. */
export async function loadLearnData(): Promise<LearnData> {
  const [rows, today, stats, insight, profile, maia] = await Promise.all([
    training.lessons().catch(() => [] as LessonProgress[]),
    training.today(tzOffsetMinutes()).catch(() => null),
    training.stats().catch(() => null),
    training.latestInsight().catch(() => null),
    training.puzzleProfile().catch(() => null),
    training.maiaSummary().catch(() => null),
  ]);
  const rating =
    maia && maia.games > 0
      ? toChessComRapid(maia.suggestedElo)
      : profile && profile.attempts > 0
        ? // Puzzle ratings run a few hundred points above game ratings.
          profile.rating - 300
        : 1000;
  const fromCoach = [...(insight?.weaknesses ?? [])]
    .sort((a, b) => a.priority - b.priority)
    .flatMap((w) => w.drillTags);
  const fromGames = (stats?.byTag ?? []).map((t) => t.key);
  return {
    map: progressMap(rows),
    today: today?.date ?? new Date().toISOString().slice(0, 10),
    level: levelForRating(rating),
    weakTags: [...new Set([...fromCoach, ...fromGames])]
      .filter((t) => !CONTEXT_TAGS.has(t))
      .slice(0, 6),
  };
}

export const suggestionFor = (d: LearnData): Suggestion | null =>
  suggestLesson([...allChapters(), ...guideInfos()], d.map, d.today, d.level, d.weakTags, tagLabel);

let guideInfoCache: LessonInfo[] | null = null;
/** The opening guides in the shape of chapters, for lists and progress. */
export function guideInfos(): LessonInfo[] {
  guideInfoCache ??= openingGuides().map((g) => ({
    id: `op-${g.id}`,
    title: g.name,
    track: "openings",
    level: g.level,
    minutes: 6 + g.vars.length * 3,
    why: g.idea,
    themes: ["opening"],
    tags: [],
    books: g.books,
  }));
  return guideInfoCache;
}

export function StageMark({ p, today }: { p?: LessonProgress; today: string }) {
  if (!p) return <span style={{ width: 88, flex: "none" }} />;
  const due = isDue(p, today);
  return (
    <span style={{ width: 88, flex: "none", textAlign: "right" }}>
      {due ? (
        <Badge variant="light" color="yellow">
          Check due
        </Badge>
      ) : (
        <Text size="sm" c={p.stage >= 4 ? "teal" : "dimmed"} component="span">
          {p.stage >= 4 && <IconCheck size={14} style={{ verticalAlign: "-2px" }} />}{" "}
          {STAGES[p.stage]}
        </Text>
      )}
    </span>
  );
}

function ChapterRow({
  c,
  no,
  showLevel = true,
  data,
  onOpen,
}: {
  c: LessonInfo;
  no?: number;
  showLevel?: boolean;
  data: LearnData;
  onOpen: (id: string) => void;
}) {
  const p = data.map.get(c.id);
  return (
    <UnstyledButton
      className={classes.row}
      onClick={() => onOpen(c.id)}
      data-testid={`chapter-${c.id}`}
    >
      {no !== undefined && (
        <Text c="dimmed" w={22} ta="right" style={{ flex: "none" }}>
          {no}
        </Text>
      )}
      <span style={{ flex: 1, minWidth: 0 }}>
        <Text fw={550}>{c.title}</Text>
        <Text size="sm" c="dimmed" lineClamp={1}>
          {c.why}
        </Text>
      </span>
      <Text size="sm" c="dimmed" style={{ flex: "none" }} visibleFrom="sm">
        {showLevel ? `${LEVEL_LABELS[c.level]} · ` : ""}
        {c.minutes} min
      </Text>
      <StageMark p={p} today={data.today} />
    </UnstyledButton>
  );
}

function Shelf({
  data,
  onBook,
  onOpen,
  onPlace,
}: {
  data: LearnData;
  onBook: (id: string) => void;
  onOpen: (id: string) => void;
  onPlace: (p: Place) => void;
}) {
  const [query, setQuery] = useState("");
  const chapters = allChapters();
  const guides = guideInfos();
  const next = useMemo(() => suggestionFor(data), [data]);
  const q = query.trim().toLowerCase();
  const hits = q
    ? [...chapters, ...guides].filter((c) =>
        `${c.title} ${c.why} ${c.tags.map(tagLabel).join(" ")} ${bookOf(c.track).title}`
          .toLowerCase()
          .includes(q),
      )
    : [];
  const due = [...chapters, ...guides].filter((c) => isDue(data.map.get(c.id), data.today)).length;

  return (
    <Stack gap={28}>
      <PageHeader
        title="Learn"
        text={`${chapters.length} chapters and ${guides.length} opening guides.`}
        right={
          <TextInput
            placeholder="Search lessons"
            aria-label="Search lessons"
            leftSection={<IconSearch size={16} />}
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
            w={240}
            maw="100%"
          />
        }
      />
      {q ? (
        <div className={classes.leaf}>
          {hits.length === 0 && (
            <Text p="md" c="dimmed">
              No chapter mentions that. Named opening lines have their own search under Openings.
            </Text>
          )}
          {hits.slice(0, 40).map((c) => (
            <ChapterRow key={c.id} c={c} data={data} onOpen={onOpen} />
          ))}
        </div>
      ) : (
        <>
          <BookShelf
            onOpen={onBook}
            books={[...BOOKS, OPENINGS_BOOK].map((b) => {
              const list = b.id === "openings" ? guides : chapters.filter((c) => c.track === b.id);
              const s = bookProgress(list, data.map);
              return {
                id: b.id,
                title: b.title,
                blurb: b.blurb,
                note: s.learned > 0 ? `${s.learned} of ${s.total}` : `${s.total}`,
              };
            })}
          >
            The numbers count each book's chapters. You master one by solving it again on later
            days.
          </BookShelf>
          {next && (
            <div className={classes.feature}>
              <Cover track={next.lesson.track} width={96} />
              <Group
                justify="space-between"
                wrap="nowrap"
                style={{ flex: 1 }}
                className={classes.featureText}
              >
                <div>
                  <Text c="dimmed">
                    {next.reason}
                    {next.kind === "check" && due > 1 ? ` ${due} are due.` : ""}
                  </Text>
                  <Text fz={26} fw={500} lh={1.25}>
                    {next.lesson.title}
                  </Text>
                  <Text c="dimmed">
                    {bookOf(next.lesson.track).title} · {next.lesson.minutes} min
                  </Text>
                </div>
                <Button size="md" style={{ flex: "none" }} onClick={() => onOpen(next.lesson.id)}>
                  {next.kind === "check"
                    ? "Check"
                    : next.kind === "continue"
                      ? "Continue"
                      : "Start"}
                </Button>
              </Group>
            </div>
          )}
          {LibraryShelf && (
            <Suspense fallback={<Loader />}>
              <LibraryShelf onOpen={onPlace} />
            </Suspense>
          )}
        </>
      )}
    </Stack>
  );
}

function BookPage({
  id,
  data,
  onBack,
  onOpen,
}: {
  id: string;
  data: LearnData;
  onBack: () => void;
  onOpen: (id: string) => void;
}) {
  const book = bookOf(id);
  const chapters = allChapters().filter((c) => c.track === id);
  const levels = [...new Set(chapters.map((c) => c.level))].sort();
  const reading = [...new Set(chapters.flatMap((c) => c.books))];
  const s = bookProgress(chapters, data.map);
  let no = 0;
  return (
    <div className={classes.openBook}>
      <div className={classes.bookSide}>
        <BackButton label="Learn" onClick={onBack} />
        <Cover track={id} width={PHONE ? 150 : 270} />
        <Text c="dimmed" mt="md">
          {book.blurb}
        </Text>
        <Text mt="sm">
          {s.learned} of {s.total} chapters learned
        </Text>
      </div>
      <div className={classes.leaf}>
        <Title order={2} fz={32} mb="lg">
          {book.title}
        </Title>
        {levels.map((level) => (
          <div key={level} className={classes.part}>
            <SectionTitle>
              {LEVEL_LABELS[level]}{" "}
              <Text span c="dimmed" fw={400}>
                {LEVEL_RATINGS[level]}
              </Text>
            </SectionTitle>
            {chapters
              .filter((c) => c.level === level)
              .map((c) => (
                <ChapterRow
                  key={c.id}
                  c={c}
                  no={++no}
                  showLevel={false}
                  data={data}
                  onOpen={onOpen}
                />
              ))}
          </div>
        ))}
        {reading.length > 0 && (
          <div className={classes.part}>
            <SectionTitle>Books to read alongside</SectionTitle>
            <Text size="sm" c="dimmed" style={{ lineHeight: 1.8 }}>
              {reading.join(" · ")}
            </Text>
          </div>
        )}
      </div>
    </div>
  );
}

/** Opens a chapter in the right mode and keeps its progress up to date. */
export function Chapter({
  id,
  data,
  onData,
  onExit,
  exitLabel,
  onOpen,
}: {
  id: string;
  data: LearnData;
  onData: (d: LearnData) => void;
  onExit: () => void;
  exitLabel?: string;
  onOpen?: (id: string) => void;
}) {
  const lesson = useMemo(() => loadLesson(id), [id]);
  // Decided when the chapter opens: finishing it changes the due date.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const check = useMemo(() => isDue(data.map.get(id), data.today), [id]);
  const onProgress = useCallback(
    (p: LessonProgress) => onData({ ...data, map: new Map(data.map).set(p.lessonId, p) }),
    [data, onData],
  );
  if (!lesson) return <Text>This chapter is missing.</Text>;
  const list =
    lesson.track === "openings"
      ? guideInfos()
      : allChapters().filter((c) => c.track === lesson.track);
  const next = list[list.findIndex((c) => c.id === id) + 1];
  return (
    <LessonReader
      key={id}
      lesson={lesson}
      progress={data.map.get(id)}
      check={check}
      onProgress={onProgress}
      onExit={onExit}
      exitLabel={exitLabel}
      onNextLesson={onOpen && next ? () => onOpen(next.id) : undefined}
      nextTitle={next?.title}
    />
  );
}

export default function LearnPage({
  initial,
  initialPlace,
  onUsed,
}: {
  initial?: string | null;
  initialPlace?: Place | null;
  onUsed?: () => void;
}) {
  const [data, setData] = useState<LearnData | null>(null);
  const [book, setBook] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [place, setPlace] = useState<Place | null>(initialPlace ?? null);

  useEffect(() => {
    loadLearnData().then(setData);
  }, []);
  // Another screen can send you straight to a chapter or a book.
  useEffect(() => {
    if (initialPlace) onUsed?.();
    if (!initial) return;
    if (initial === "openings" || BOOKS.some((b) => b.id === initial)) setBook(initial);
    else setOpen(initial);
    onUsed?.();
  }, [initial, initialPlace, onUsed]);

  if (!data) return <Loader />;
  if (place && LibraryBook)
    return (
      <Suspense fallback={<Loader />}>
        <LibraryBook place={place} onBack={() => setPlace(null)} />
      </Suspense>
    );
  if (open)
    return (
      <Chapter
        id={open}
        data={data}
        onData={setData}
        onExit={() => {
          setBook(loadLesson(open)?.track ?? null);
          setOpen(null);
        }}
        onOpen={setOpen}
      />
    );
  if (book === "openings")
    return <OpeningIndex data={data} onBack={() => setBook(null)} onOpen={setOpen} />;
  if (book) return <BookPage id={book} data={data} onBack={() => setBook(null)} onOpen={setOpen} />;
  return <Shelf data={data} onBook={setBook} onOpen={setOpen} onPlace={setPlace} />;
}
