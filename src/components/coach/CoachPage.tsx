// The Coach: one shell with a few places. Home tells you what to do today; the rest is there when
// you want to choose for yourself.
import {
  Alert,
  Group,
  Loader,
  ScrollArea,
  SimpleGrid,
  Stack,
  Text,
  UnstyledButton,
} from "@mantine/core";
import {
  IconBook2,
  IconChartLine,
  IconChess,
  IconHome,
  IconNotebook,
  IconSettings,
  IconTarget,
  IconZoomCheck,
} from "@tabler/icons-react";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { PHONE } from "@/utils/platform";
import {
  type GameSummary,
  type Insight,
  type Mistake,
  type TrainingStats,
  training,
} from "@/utils/training";
import PhoneSettings from "@/phone/PhoneSettings";
import classes from "./Coach.module.css";
import CoachPlay from "./CoachPlay";
import CoachPuzzles, { type PracticeTarget } from "./CoachPuzzles";
import CoachSettings from "./CoachSettings";
import EndgameCourse from "./endgame/EndgameCourse";
import GameReview from "./games/GameReview";
import GamesPage from "./games/GamesPage";
import LearnPage, { type Place } from "./learn/LearnPage";
import TodayLesson from "./lesson/TodayLesson";
import { MistakeDetail } from "./MistakeDetail";
import MistakeDrill from "./MistakeDrill";
import OpeningsPage from "./openings/OpeningsPage";
import ProgressPage from "./ProgressPage";
import StudiesPage, { useAutoStudies } from "./studies/StudiesPage";
import TrainersPage from "./trainers/TrainersPage";
import type { GameId } from "./trainers/trainerLogic";
import { TRAINERS } from "./trainers/trainerLogic";
import { PageHeader, Piece, SectionTitle } from "./ui";

// Checked here and not through PHONE, so that the desktop build leaves these files out.
const Notebook =
  import.meta.env.VITE_PHONE === "1" ? lazy(() => import("@/phone/library/Notebook")) : null;
const HubStrip =
  import.meta.env.VITE_PHONE === "1" ? lazy(() => import("@/phone/library/HubStrip")) : null;

const ALL_TABS = [
  { id: "home", label: "Home", icon: IconHome },
  { id: "learn", label: "Learn", icon: IconBook2 },
  { id: "practice", label: "Practice", icon: IconTarget },
  { id: "games", label: "Games", icon: IconZoomCheck },
  { id: "play", label: "Play", icon: IconChess },
  { id: "notebook", label: "Notebook", icon: IconNotebook },
  { id: "progress", label: "Progress", icon: IconChartLine },
  { id: "settings", label: "Settings", icon: IconSettings },
] as const;
type Tab = (typeof ALL_TABS)[number]["id"];
/** Your games, Maia and the Lichess studies need the desktop app. */
const DESKTOP_ONLY: string[] = ["games", "play", "drills", "studies"];
/** The notebook and your own books live in the browser version, which all your devices can open. */
const onThisDevice = (x: { id: string }) =>
  PHONE ? !DESKTOP_ONLY.includes(x.id) : x.id !== "notebook";
const TABS = ALL_TABS.filter(onThisDevice);

const AREAS = [
  {
    id: "drills",
    piece: "pawn-white",
    title: "My mistakes",
    text: "Positions where you went wrong. Find the better move this time.",
  },
  {
    id: "puzzles",
    piece: "queen-white",
    title: "Puzzles",
    text: PHONE
      ? "Ten at your level: mixed, or any theme you pick."
      : "Aimed at your weak spots, or any theme you pick.",
  },
  {
    id: "openings",
    piece: "knight-white",
    title: "My repertoire",
    text: "Your own opening lines, reviewed just before you forget them.",
  },
  {
    id: "endgames",
    piece: "king-white",
    title: "Endgame drills",
    text: "Play the key endings out against the engine.",
  },
  {
    id: "studies",
    piece: "rook-white",
    title: "Lichess studies",
    text: "Lessons on any topic, sent to your Lichess account.",
  },
] as const;
type Area = (typeof AREAS)[number]["id"] | GameId;

function PracticePage({
  area,
  setArea,
  stats,
  insight,
  target,
  onTargetUsed,
  reload,
}: {
  area: Area | null;
  setArea: (a: Area | null) => void;
  stats: TrainingStats | null;
  insight: Insight | null;
  target: PracticeTarget | null;
  onTargetUsed: () => void;
  reload: () => void;
}) {
  const weak = [
    ...[...(insight?.weaknesses ?? [])]
      .sort((a, b) => a.priority - b.priority)
      .flatMap((w) => w.drillTags),
    ...(stats?.byTag ?? []).map((t) => t.key),
  ];
  const info = AREAS.find((a) => a.id === area);
  if (info)
    return (
      <Stack gap="lg">
        <PageHeader
          title={info.title}
          text={
            info.id === "drills" && stats && stats.cardsRetired > 0
              ? `${stats.cardsRetired} solved for good. They only come back now and then for a quick re-test.`
              : undefined
          }
          onBack={() => setArea(null)}
          backLabel="Practice"
        />
        {info.id === "drills" ? (
          <MistakeDrill onChange={reload} />
        ) : info.id === "openings" ? (
          <OpeningsPage />
        ) : info.id === "endgames" ? (
          <EndgameCourse />
        ) : info.id === "studies" ? (
          <StudiesPage />
        ) : (
          <CoachPuzzles insight={insight} initialTarget={target} onTargetUsed={onTargetUsed} />
        )}
      </Stack>
    );
  if (area && TRAINERS.some((t) => t.id === area))
    return <TrainersPage key={area} initial={area as GameId} onExit={() => setArea(null)} />;

  return (
    <Stack gap={28}>
      <PageHeader title="Practice" />
      <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="md">
        {AREAS.filter(onThisDevice).map((a) => (
          <UnstyledButton key={a.id} className={classes.tile} onClick={() => setArea(a.id)}>
            <Group wrap="nowrap" align="center" gap="md">
              <Piece name={a.piece} />
              <div>
                <Text fw={500} fz={20}>
                  {a.title}
                </Text>
                <Text c="dimmed" mt={2} lh={1.4}>
                  {a.text}
                </Text>
                {a.id === "drills" && stats && stats.cardsDue > 0 && (
                  <Text mt={4}>{stats.cardsDue} waiting</Text>
                )}
              </div>
            </Group>
          </UnstyledButton>
        ))}
      </SimpleGrid>
      <div>
        <SectionTitle>Practice games</SectionTitle>
        <Text c="dimmed" size="sm" mb="md" maw={640}>
          Short rounds of about three minutes. Each trains one skill you use in every real game, and
          you only compete with your own best.
        </Text>
        <TrainersPage weakTags={weak} onPick={setArea} />
      </div>
    </Stack>
  );
}

export default function CoachPage() {
  const [stats, setStats] = useState<TrainingStats | null>(null);
  const [insight, setInsight] = useState<Insight | null>(null);
  const [selected, setSelected] = useState<Mistake | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("home");
  // Clicking the tab you are on takes you back to its first page.
  const [visit, setVisit] = useState(0);
  const [area, setArea] = useState<Area | null>(null);
  const [practice, setPractice] = useState<PracticeTarget | null>(null);
  const [chapter, setChapter] = useState<string | null>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const [reviewNotes, setReviewNotes] = useState(false);
  const [review, setReview] = useState<GameSummary | null>(null);
  useAutoStudies();
  const clearPractice = useCallback(() => setPractice(null), []);
  const clearChapter = useCallback(() => {
    setChapter(null);
    setPlace(null);
  }, []);

  const reload = useCallback(() => {
    training
      .stats()
      .then(setStats)
      .catch((e) => setLoadError(String(e)));
    training
      .latestInsight()
      .then(setInsight)
      .catch(() => {});
  }, []);
  useEffect(() => {
    reload();
  }, [reload]);

  function go(t: Tab) {
    setReview(null);
    setArea(null);
    setReviewNotes(false);
    setTab(t);
    setVisit((v) => v + 1);
  }

  const openBook = (p: Place) => {
    setPlace(p);
    setTab("learn");
  };
  const openLesson = (id: string) => {
    setChapter(id);
    setTab("learn");
  };

  return (
    <div className={classes.page}>
      <nav className={classes.nav} aria-label="Coach">
        {TABS.map((t) => (
          <UnstyledButton
            key={t.id}
            className={classes.navItem}
            data-active={tab === t.id || undefined}
            aria-current={tab === t.id ? "page" : undefined}
            ml={t.id === "settings" ? "auto" : undefined}
            onClick={() => go(t.id)}
          >
            <t.icon className={classes.navIcon} size={23} stroke={1.6} aria-hidden="true" />
            {t.label}
          </UnstyledButton>
        ))}
      </nav>
      <ScrollArea style={{ flex: 1, minHeight: 0 }}>
        <div className={classes.body} key={`${tab}-${visit}`}>
          {loadError && (
            <Alert color="red" mb="md">
              {loadError}
            </Alert>
          )}
          {tab === "home" &&
            (review ? (
              <GameReview game={review} onExit={() => setReview(null)} exitLabel="Home" />
            ) : (
              <>
                <TodayLesson onDataChanged={reload} onReview={setReview} />
                {HubStrip && (
                  <Suspense>
                    <HubStrip
                      onBook={openBook}
                      onReview={() => {
                        setReviewNotes(true);
                        setTab("notebook");
                      }}
                    />
                  </Suspense>
                )}
              </>
            ))}
          {tab === "learn" && (
            <LearnPage initial={chapter} initialPlace={place} onUsed={clearChapter} />
          )}
          {tab === "notebook" && Notebook && (
            <Suspense fallback={<Loader />}>
              <Notebook review={reviewNotes} onLesson={openLesson} onBook={openBook} />
            </Suspense>
          )}
          {tab === "practice" && (
            <PracticePage
              area={area}
              setArea={setArea}
              stats={stats}
              insight={insight}
              target={practice}
              onTargetUsed={clearPractice}
              reload={reload}
            />
          )}
          {tab === "games" && <GamesPage onChanged={reload} />}
          {tab === "play" && <CoachPlay />}
          {tab === "progress" && (
            <ProgressPage
              stats={stats}
              insight={insight}
              reload={reload}
              openMistake={async (id) => setSelected(await training.mistake(id))}
              onPractice={(t) => {
                setPractice(t);
                setArea("puzzles");
                setTab("practice");
              }}
              onBook={openLesson}
            />
          )}
          {tab === "settings" && (PHONE ? <PhoneSettings /> : <CoachSettings />)}
        </div>
      </ScrollArea>
      <MistakeDetail mistake={selected} onClose={() => setSelected(null)} />
    </div>
  );
}
