// Progress: what got better, what costs you games, and how much of the library is yours.
import { LineChart } from "@mantine/charts";
import {
  Button,
  Card,
  Collapse,
  Group,
  List,
  Progress,
  ScrollArea,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Title,
} from "@mantine/core";
import { IconChevronDown, IconChevronRight, IconPuzzle, IconRefresh } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { PHONE } from "@/utils/platform";
import {
  type GameBest,
  type Insight,
  type MaiaSummary,
  type Mistake,
  primaryLabel,
  type PuzzleProfile,
  TAG_LABELS,
  tagLabel,
  type TrainingStats,
  training,
} from "@/utils/training";
import classes from "./Coach.module.css";
import type { PracticeTarget } from "./CoachPuzzles";
import { allChapters, BOOKS, OPENINGS_BOOK } from "./learn/catalog";
import { guideInfos } from "./learn/LearnPage";
import { bookProgress, type ProgressMap, progressMap } from "./learn/mastery";
import { MistakeDetail } from "./MistakeDetail";
import { toChessComRapid } from "./playLogic";
import { TRAINERS } from "./trainers/trainerLogic";
import { PageHeader, SectionTitle } from "./ui";

function StatTile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className={classes.surface}>
      <Text size="sm" c="dimmed">
        {label}
      </Text>
      <Text fz={26} fw={700}>
        {value}
      </Text>
      {hint && (
        <Text size="sm" c="dimmed">
          {hint}
        </Text>
      )}
    </div>
  );
}

/** What you know (chapters by stage) and what you can do (practice games), side by side. */
function SkillMap({ onBook }: { onBook: (id: string) => void }) {
  const [map, setMap] = useState<ProgressMap>(new Map());
  const [bests, setBests] = useState<GameBest[]>([]);
  useEffect(() => {
    training
      .lessons()
      .then((r) => setMap(progressMap(r)))
      .catch(() => {});
    training
      .gameBests()
      .then(setBests)
      .catch(() => {});
  }, []);
  return (
    <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
      <div className={classes.surface}>
        <SectionTitle>What you have learned</SectionTitle>
        <Stack gap={10}>
          {[...BOOKS, OPENINGS_BOOK].map((b) => {
            const list =
              b.id === "openings" ? guideInfos() : allChapters().filter((c) => c.track === b.id);
            const s = bookProgress(list, map);
            return (
              <button
                key={b.id}
                type="button"
                onClick={() => onBook(b.id)}
                style={{ all: "unset", cursor: "pointer", display: "block" }}
              >
                <Group justify="space-between">
                  <Text size="sm">{b.title}</Text>
                  <Text size="sm" c="dimmed">
                    {s.learned} of {s.total}
                    {s.mastered > 0 ? ` · ${s.mastered} mastered` : ""}
                  </Text>
                </Group>
                <Progress
                  value={s.percent}
                  size={6}
                  color={b.color}
                  aria-label={`${b.title}: ${s.percent}%`}
                />
              </button>
            );
          })}
        </Stack>
      </div>
      <div className={classes.surface}>
        <SectionTitle>What you can do under pressure</SectionTitle>
        <Stack gap={10}>
          {TRAINERS.map((t) => {
            const b = bests.find((x) => x.game === t.id);
            return (
              <div key={t.id}>
                <Group justify="space-between">
                  <Text size="sm">{t.skill}</Text>
                  <Text size="sm" c="dimmed">
                    {b ? `${b.accuracy}% · best ${b.best}` : "Not played yet"}
                  </Text>
                </Group>
                <Progress value={b?.accuracy ?? 0} size={6} aria-label={t.skill} />
              </div>
            );
          })}
        </Stack>
      </div>
    </SimpleGrid>
  );
}

function InsightCard({
  insight,
  onOpenMistake,
  onRefreshed,
  onPractice,
}: {
  insight: Insight | null;
  onOpenMistake: (id: number) => void;
  onRefreshed: () => void;
  onPractice: (t: PracticeTarget) => void;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    setLoading(true);
    setError(null);
    try {
      await training.runInsights();
      onRefreshed();
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card withBorder radius={12} p="lg">
      <Stack gap="sm">
        <Group justify="space-between">
          <Title order={5}>What the coach sees</Title>
          <Button
            size="xs"
            variant="light"
            leftSection={<IconRefresh size="0.9rem" />}
            loading={loading}
            onClick={refresh}
          >
            {insight ? "Refresh" : "Analyse my patterns"}
          </Button>
        </Group>
        {error && (
          <Text size="sm" c="red">
            {error}
          </Text>
        )}
        {!insight && !error && (
          <Text size="sm" c="dimmed">
            After a few analysed games, the coach looks across all your mistakes and finds the
            habits that cost you the most.
          </Text>
        )}
        {insight && (
          <>
            <Text>{insight.summary}</Text>
            {[...insight.weaknesses]
              .sort((a, b) => a.priority - b.priority)
              .map((w) => (
                <Card key={w.title} withBorder p="sm" bg="var(--mantine-color-default-hover)">
                  <Stack gap={4}>
                    <Text fw={600}>
                      {w.priority}. {w.title}
                    </Text>
                    <Text size="sm">{w.evidence}</Text>
                    <Text size="sm" fw={500}>
                      Rule: {w.ruleOfThumb}
                    </Text>
                    {w.puzzleThemes.length > 0 && (
                      <Group>
                        <Button
                          size="compact-xs"
                          variant="light"
                          leftSection={<IconPuzzle size="0.8rem" />}
                          onClick={() => onPractice({ title: w.title, themes: w.puzzleThemes })}
                        >
                          Practise this
                        </Button>
                      </Group>
                    )}
                    {w.mistakeIds.length > 0 && (
                      <Group gap={4}>
                        <Text size="xs" c="dimmed">
                          Examples:
                        </Text>
                        {w.mistakeIds.map((id) => (
                          <Button
                            key={id}
                            size="compact-xs"
                            variant="subtle"
                            onClick={() => onOpenMistake(id)}
                          >
                            #{id}
                          </Button>
                        ))}
                      </Group>
                    )}
                  </Stack>
                </Card>
              ))}
            {insight.plan.length > 0 && (
              <>
                <Text fw={600} size="sm">
                  This week
                </Text>
                <List size="sm">
                  {insight.plan.map((p) => (
                    <List.Item key={p}>{p}</List.Item>
                  ))}
                </List>
              </>
            )}
            {insight.strengths.length > 0 && (
              <Text size="sm" c="dimmed">
                Strengths: {insight.strengths.join(" · ")}
              </Text>
            )}
            {insight.progressNote && (
              <Text size="sm" c="dimmed">
                Progress: {insight.progressNote}
              </Text>
            )}
            <Text size="xs" c="dimmed">
              Based on {insight.mistakesAnalyzed} mistakes · {insight.createdAt}
            </Text>
          </>
        )}
      </Stack>
    </Card>
  );
}

function CountBars({
  title,
  rows,
  label = (k: string) => k,
}: {
  title: string;
  rows: { key: string; count: number }[];
  label?: (k: string) => string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <Card withBorder radius={12} p="lg">
      <Title order={6} mb="xs">
        {title}
      </Title>
      <Stack gap={6}>
        {rows.length === 0 && (
          <Text size="sm" c="dimmed">
            No data yet
          </Text>
        )}
        {rows.slice(0, 8).map((r) => (
          <div key={r.key}>
            <Group justify="space-between" gap={4}>
              <Text size="xs">{label(r.key)}</Text>
              <Text size="xs" c="dimmed">
                {r.count}
              </Text>
            </Group>
            <Progress value={(r.count / max) * 100} size="sm" />
          </div>
        ))}
      </Stack>
    </Card>
  );
}

export default function ProgressPage({
  stats,
  insight,
  reload,
  openMistake,
  onPractice,
  onBook,
}: {
  stats: TrainingStats | null;
  insight: Insight | null;
  reload: () => void;
  openMistake: (id: number) => void;
  onPractice: (t: PracticeTarget) => void;
  onBook: (id: string) => void;
}) {
  const [profile, setProfile] = useState<PuzzleProfile | null>(null);
  const [maia, setMaia] = useState<MaiaSummary | null>(null);
  const [details, setDetails] = useState(false);
  const [library, setLibrary] = useState(false);
  const [selected, setSelected] = useState<Mistake | null>(null);

  useEffect(() => {
    training
      .puzzleProfile()
      .then(setProfile)
      .catch(() => {});
    training
      .maiaSummary()
      .then(setMaia)
      .catch(() => {});
  }, []);

  // Without your games there is less to show: puzzles, the library and the practice games.
  if (PHONE)
    return (
      <Stack>
        <PageHeader title="Progress" />
        <StatTile
          label="Puzzle rating"
          value={profile && profile.attempts > 0 ? String(profile.rating) : "–"}
          hint={profile ? `${profile.solved} of ${profile.attempts} solved` : undefined}
        />
        <SkillMap onBook={onBook} />
      </Stack>
    );

  // Exclude pure context tags from the "what goes wrong" chart.
  const contextTags = new Set(["was_winning", "was_losing", "time_pressure", "rushed"]);
  return (
    <Stack>
      <PageHeader title="Progress" />
      <SimpleGrid cols={{ base: 1, sm: 3 }}>
        <StatTile
          label="Mistakes per game"
          value={(stats?.mistakesPerGame ?? 0).toFixed(1)}
          hint={`${stats?.games ?? 0} games analysed · lower is better`}
        />
        <StatTile
          label="Puzzle rating"
          value={profile && profile.attempts > 0 ? String(Math.round(profile.rating)) : "–"}
          hint={profile ? `${profile.solved}/${profile.attempts} solved` : undefined}
        />
        <StatTile
          label="Beating Maia at"
          value={maia && maia.games > 0 ? String(maia.suggestedElo) : "–"}
          hint={
            maia && maia.games > 0
              ? `≈ ${toChessComRapid(maia.suggestedElo)} Chess.com rapid · ${maia.games} games`
              : "Play a game to find your level"
          }
        />
      </SimpleGrid>
      {(stats?.monthlyRate.length ?? 0) > 1 && (
        <Card withBorder radius={12} p="lg">
          <Title order={6} mb="xs">
            Mistakes per game over time
          </Title>
          <LineChart
            h={200}
            data={stats!.monthlyRate}
            dataKey="month"
            series={[{ name: "mistakesPerGame", label: "Mistakes / game", color: "brass.4" }]}
            curveType="monotone"
          />
        </Card>
      )}
      <InsightCard
        insight={insight}
        onOpenMistake={openMistake}
        onRefreshed={reload}
        onPractice={onPractice}
      />
      <SkillMap onBook={onBook} />
      <Button
        variant="subtle"
        justify="flex-start"
        leftSection={details ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
        onClick={() => setDetails((d) => !d)}
      >
        Breakdown
      </Button>
      <Collapse expanded={details}>
        <SimpleGrid cols={{ base: 1, md: 2 }}>
          <CountBars
            title="What goes wrong"
            rows={(stats?.byTag ?? []).filter((r) => !contextTags.has(r.key))}
            label={tagLabel}
          />
          <CountBars
            title="When it goes wrong"
            rows={[
              ...(stats?.byPhase ?? []),
              ...(stats?.byTag ?? [])
                .filter((r) => contextTags.has(r.key))
                .map((r) => ({ ...r, key: tagLabel(r.key) })),
            ]}
          />
          <CountBars title="By opening" rows={stats?.byOpening ?? []} />
          <CountBars title="By time control" rows={stats?.byTimeControl ?? []} />
        </SimpleGrid>
      </Collapse>
      <Button
        variant="subtle"
        justify="flex-start"
        leftSection={library ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
        onClick={() => setLibrary((d) => !d)}
      >
        All my mistakes
      </Button>
      <Collapse expanded={library}>{library && <MistakeList openMistake={setSelected} />}</Collapse>
      <MistakeDetail mistake={selected} onClose={() => setSelected(null)} />
    </Stack>
  );
}

function MistakeList({ openMistake }: { openMistake: (m: Mistake) => void }) {
  const [tag, setTag] = useState<string | null>(null);
  const [phase, setPhase] = useState<string | null>(null);
  const [severity, setSeverity] = useState<string | null>(null);
  const [rows, setRows] = useState<Mistake[]>([]);

  useEffect(() => {
    training
      .mistakes({ tag, phase, severity, limit: 300 })
      .then(setRows)
      .catch(() => setRows([]));
  }, [tag, phase, severity]);

  return (
    <Stack>
      <Group>
        <Select
          placeholder="Any pattern"
          clearable
          data={Object.entries(TAG_LABELS).map(([value, label]) => ({ value, label }))}
          value={tag}
          onChange={setTag}
        />
        <Select
          placeholder="Any phase"
          clearable
          data={["opening", "middlegame", "endgame"]}
          value={phase}
          onChange={setPhase}
        />
        <Select
          placeholder="Any severity"
          clearable
          data={["blunder", "mistake", "inaccuracy"]}
          value={severity}
          onChange={setSeverity}
        />
        <Text size="sm" c="dimmed">
          {rows.length} shown
        </Text>
      </Group>
      <ScrollArea h="calc(100vh - 220px)">
        <Table highlightOnHover>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Date</Table.Th>
              <Table.Th>Opponent</Table.Th>
              <Table.Th>Move</Table.Th>
              <Table.Th>Played / Best</Table.Th>
              <Table.Th>Win % lost</Table.Th>
              <Table.Th>What happened</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((m) => (
              <Table.Tr key={m.id} style={{ cursor: "pointer" }} onClick={() => openMistake(m)}>
                <Table.Td>{m.date}</Table.Td>
                <Table.Td>{m.opponent}</Table.Td>
                <Table.Td>{Math.floor(m.ply / 2) + 1}</Table.Td>
                <Table.Td>
                  <Text span c="red">
                    {m.playedSan}
                  </Text>{" "}
                  /{" "}
                  <Text span c="green">
                    {m.bestSan}
                  </Text>
                </Table.Td>
                <Table.Td>{Math.round(m.winDrop)}</Table.Td>
                <Table.Td>{primaryLabel(m.tags)}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </ScrollArea>
    </Stack>
  );
}
