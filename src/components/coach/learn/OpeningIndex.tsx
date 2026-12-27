// Openings: guides grouped by first moves, and a searchable index of every named line.
import {
  Badge,
  Button,
  Group,
  Loader,
  SegmentedControl,
  Select,
  Stack,
  Text,
  TextInput,
  UnstyledButton,
} from "@mantine/core";
import { IconSearch } from "@tabler/icons-react";
import { useDebouncedValue } from "@mantine/hooks";
import { useEffect, useMemo, useState } from "react";
import { training } from "@/utils/training";
import classes from "../Coach.module.css";
import { MistakeBoard } from "../MistakeBoard";
import { sanToUci } from "../openings/repertoire";
import { MoveList, PageHeader, SectionTitle } from "../ui";
import { LEVEL_LABELS, openingGuides, OPENINGS_BOOK } from "./catalog";
import { type LinePly, playSans, START_FEN } from "./format";
import { type LearnData, StageMark } from "./LearnPage";
import LessonReader from "./LessonReader";
import { lineLesson, lineOwner, type NamedRow, soundness } from "./openings";

const GROUP_TITLES: Record<string, string> = {
  "1.e4 e5": "1.e4 e5: open games",
  "1.e4 c5": "1.e4 c5: the Sicilian",
  "1.e4 other": "1.e4 and other replies",
  "1.d4 d5": "1.d4 d5: Queen's Gambit family",
  "1.d4 Nf6": "1.d4 Nf6: Indian defences",
  "1.d4 other": "1.d4 and other replies",
  "1.d4 systems": "1.d4 systems",
  Flank: "Flank openings",
};
const GROUP_ORDER = [
  "1.e4 e5",
  "1.e4 c5",
  "1.e4 other",
  "1.d4 systems",
  "1.d4 d5",
  "1.d4 Nf6",
  "1.d4 other",
  "Flank",
];

type Side = "white" | "black";

function Guides({ data, onOpen }: { data: LearnData; onOpen: (id: string) => void }) {
  const [side, setSide] = useState<"any" | Side>("any");
  const guides = openingGuides().filter((g) => side === "any" || g.side === side);
  return (
    <Stack gap="xl">
      <SegmentedControl
        w="fit-content"
        value={side}
        onChange={(v) => setSide(v as typeof side)}
        data={[
          { value: "any", label: "Both colours" },
          { value: "white", label: "For White" },
          { value: "black", label: "For Black" },
        ]}
      />
      {GROUP_ORDER.filter((k) => guides.some((g) => g.group === k)).map((k) => (
        <div key={k}>
          <SectionTitle>{GROUP_TITLES[k]}</SectionTitle>
          <div className={classes.leaf}>
            {guides
              .filter((g) => g.group === k)
              .map((g) => (
                <UnstyledButton
                  key={g.id}
                  className={classes.row}
                  onClick={() => onOpen(`op-${g.id}`)}
                >
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <Text fw={550}>{g.name}</Text>
                    <Text size="sm" c="dimmed" lineClamp={1}>
                      {g.idea}
                    </Text>
                  </span>
                  <Text size="sm" c="dimmed" style={{ flex: "none" }} visibleFrom="sm">
                    {g.side === "white" ? "White" : "Black"} · {LEVEL_LABELS[g.level]}
                  </Text>
                  <StageMark p={data.map.get(`op-${g.id}`)} today={data.today} />
                </UnstyledButton>
              ))}
          </div>
        </div>
      ))}
    </Stack>
  );
}

const PAGE = 60;

function LineView({
  row,
  onPractise,
}: {
  row: NamedRow;
  onPractise: (row: NamedRow, side: Side) => void;
}) {
  const [, name, moves, cp, more] = row;
  const owner = lineOwner(moves);
  const [side, setSide] = useState<Side>(owner);
  const [saved, setSaved] = useState<"no" | "yes" | "error">("no");
  const named = moves.split(" ").length;
  const plies: LinePly[] = useMemo(() => {
    const sans = [...moves.split(" "), ...more.split(" ").filter(Boolean)];
    return playSans(START_FEN, sans);
  }, [moves, more]);
  const [at, setAt] = useState(named);
  const verdict = soundness(cp, side);

  useEffect(() => {
    setAt(named);
    setSide(owner);
    setSaved("no");
  }, [name, moves, named, owner]);

  async function add() {
    const uci = sanToUci(moves);
    try {
      if (!uci) throw new Error("illegal line");
      await training.repSaveLine({ id: null, side, name, moves: uci, source: "mine" });
      setSaved("yes");
    } catch {
      setSaved("error");
    }
  }

  return (
    <Stack gap="sm" w={420} maw="100%" style={{ flex: "none" }}>
      <MistakeBoard
        fen={at === 0 ? START_FEN : (plies[at - 1]?.fen ?? START_FEN)}
        orientation={side}
        lastMove={at > 0 ? plies[at - 1]?.uci : null}
        size={420}
      />
      <Group justify="space-between" wrap="nowrap" align="flex-start">
        <Text fw={600}>{name}</Text>
        <Badge color={verdict.color} variant="light" style={{ flex: "none" }}>
          {verdict.label} {verdict.text}
        </Badge>
      </Group>
      <MoveList sans={plies.slice(0, named).map((p) => p.san)} at={at} onSelect={setAt} />
      {plies.length > named && (
        <div>
          <Text size="sm" c="dimmed">
            How the engine carries on
          </Text>
          <MoveList
            sans={plies.slice(named).map((p) => p.san)}
            startPly={named}
            at={at - named}
            onSelect={(k) => setAt(named + k)}
          />
        </div>
      )}
      <SegmentedControl
        size="xs"
        w="fit-content"
        value={side}
        onChange={(v) => {
          setSide(v as Side);
          setSaved("no");
        }}
        data={[
          { value: "white", label: "I play White" },
          { value: "black", label: "I play Black" },
        ]}
      />
      <Group gap="xs">
        <Button onClick={() => onPractise(row, side)}>Practise</Button>
        <Button variant="default" onClick={add} disabled={saved === "yes"}>
          {saved === "yes" ? "In your repertoire" : "Add to repertoire"}
        </Button>
      </Group>
      {saved === "error" && (
        <Text size="sm" c="red">
          Couldn't save the line. Try again.
        </Text>
      )}
    </Stack>
  );
}

const FIRST_MOVES = [
  { value: "e4 e5", label: "1.e4 e5" },
  { value: "e4 c5", label: "1.e4 c5 Sicilian" },
  { value: "e4 e6", label: "1.e4 e6 French" },
  { value: "e4 c6", label: "1.e4 c6 Caro-Kann" },
  { value: "e4 d5", label: "1.e4 d5 Scandinavian" },
  { value: "e4", label: "All 1.e4" },
  { value: "d4 d5", label: "1.d4 d5" },
  { value: "d4 Nf6", label: "1.d4 Nf6" },
  { value: "d4", label: "All 1.d4" },
  { value: "c4", label: "1.c4 English" },
  { value: "Nf3", label: "1.Nf3" },
];

function AllLines({ onPractise }: { onPractise: (row: NamedRow, side: Side) => void }) {
  const [rows, setRows] = useState<NamedRow[] | null>(null);
  const [query, setQuery] = useState("");
  const [q] = useDebouncedValue(query, 150);
  const [first, setFirst] = useState<string | null>(null);
  const [sound, setSound] = useState("any");
  const [picked, setPicked] = useState<NamedRow | null>(null);
  const [shown, setShown] = useState(PAGE);

  useEffect(() => {
    import("./data/openings.json").then((m) => setRows(m.default as unknown as NamedRow[]));
  }, []);
  const hits = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const found = (rows ?? []).filter(([eco, name, moves, cp]) => {
      if (first && moves !== first && !moves.startsWith(`${first} `)) return false;
      if (sound !== "any") {
        const label = soundness(cp, lineOwner(moves)).label;
        const ok = label === "Sound" || label === "Better for you";
        if (sound === "sound" ? !ok : ok) return false;
      }
      const hay = `${eco} ${name} ${moves}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    // Names that begin with what you typed come first.
    const lead = q.trim().toLowerCase();
    if (!lead) return found;
    const rank = (r: NamedRow) => (r[1].toLowerCase().startsWith(lead) ? 0 : 1);
    return found.sort((a, b) => rank(a) - rank(b));
  }, [rows, q, first, sound]);
  useEffect(() => setShown(PAGE), [q, first, sound]);

  if (!rows) return <Loader />;
  const current = picked && hits.includes(picked) ? picked : (hits[0] ?? null);
  return (
    <Stack>
      <Group>
        <TextInput
          placeholder="Name, ECO code or moves"
          aria-label="Search opening lines"
          leftSection={<IconSearch size={16} />}
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          w={260}
        />
        <Select
          placeholder="Any first moves"
          clearable
          data={FIRST_MOVES}
          value={first}
          onChange={setFirst}
        />
        <SegmentedControl
          value={sound}
          onChange={setSound}
          data={[
            { value: "any", label: "All" },
            { value: "sound", label: "Sound" },
            { value: "risky", label: "Risky or refuted" },
          ]}
        />
      </Group>
      <Text size="sm" c="dimmed">
        {hits.length.toLocaleString()} line{hits.length === 1 ? "" : "s"}. The verdict is
        Stockfish's, for the side that chooses the line.
      </Text>
      <Group align="flex-start" wrap="nowrap" gap="xl" className={classes.lineAndList}>
        <div className={classes.leaf} style={{ flex: 1, minWidth: 0 }}>
          {hits.slice(0, shown).map((r) => {
            const v = soundness(r[3], lineOwner(r[2]));
            return (
              <UnstyledButton
                key={`${r[1]}|${r[2]}`}
                className={classes.row}
                style={{ padding: "8px 12px" }}
                data-active={r === current || undefined}
                onClick={() => setPicked(r)}
              >
                <Text size="sm" c="dimmed" w={34} style={{ flex: "none" }}>
                  {r[0]}
                </Text>
                <Text size="sm" style={{ flex: 1, minWidth: 0 }} lineClamp={1}>
                  {r[1]}
                </Text>
                <Text size="sm" c={v.color} style={{ flex: "none" }}>
                  {v.label}
                </Text>
              </UnstyledButton>
            );
          })}
          {hits.length > shown && (
            <Button variant="subtle" fullWidth onClick={() => setShown(shown + PAGE * 2)}>
              Show more
            </Button>
          )}
          {hits.length === 0 && (
            <Text p="md" c="dimmed">
              Nothing found. Try fewer words, or moves like “e4 c5 Nf3 d6”.
            </Text>
          )}
        </div>
        {current && <LineView row={current} onPractise={onPractise} />}
      </Group>
    </Stack>
  );
}

export default function OpeningIndex({
  data,
  onBack,
  onOpen,
}: {
  data: LearnData;
  onBack: () => void;
  onOpen: (id: string) => void;
}) {
  const [view, setView] = useState("guides");
  const [practice, setPractice] = useState<{ row: NamedRow; side: Side } | null>(null);
  const lesson = useMemo(
    () => (practice ? lineLesson(practice.row, practice.side) : null),
    [practice],
  );
  if (lesson)
    return (
      <LessonReader
        lesson={lesson}
        save={false}
        onExit={() => setPractice(null)}
        exitLabel="All lines"
      />
    );
  return (
    <Stack gap="lg">
      <PageHeader
        title={OPENINGS_BOOK.title}
        text="Start with a guide: the idea, both plans, the main line and the variations you will meet."
        onBack={onBack}
        backLabel="Learn"
      />
      <SegmentedControl
        w="fit-content"
        value={view}
        onChange={setView}
        data={[
          { value: "guides", label: "Guides" },
          { value: "lines", label: "All named lines" },
        ]}
      />
      {view === "guides" ? (
        <Guides data={data} onOpen={onOpen} />
      ) : (
        <AllLines onPractise={(row, side) => setPractice({ row, side })} />
      )}
    </Stack>
  );
}
