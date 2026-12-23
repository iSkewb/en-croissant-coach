// Games: every game the coach has, and a review of each one.
import {
  Badge,
  Button,
  Group,
  Loader,
  Progress,
  Stack,
  Text,
  TextInput,
  UnstyledButton,
} from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { IconSearch } from "@tabler/icons-react";
import { useCallback, useEffect, useState } from "react";
import { events } from "@/bindings";
import { type GameSummary, INGEST_PROGRESS_ID, training } from "@/utils/training";
import { analyzeAccount, connectedAccounts } from "../autoAnalyze";
import classes from "../Coach.module.css";
import { PageHeader } from "../ui";
import GameReview from "./GameReview";
import { outcome } from "./reviewLogic";

const PAGE = 40;
const RESULT = {
  win: { label: "Won", color: "teal" },
  loss: { label: "Lost", color: "red" },
  draw: { label: "Draw", color: "gray" },
  open: { label: "Open", color: "gray" },
};

/** Fetch new games from the PGN files of the connected accounts and look for mistakes. */
export function useAnalyseNewGames(onDone: () => void) {
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  useEffect(() => {
    const un = events.progressEvent.listen(({ payload }) => {
      if (payload.id === INGEST_PROGRESS_ID) setProgress(payload.progress);
    });
    return () => {
      un.then((f) => f());
    };
  }, []);
  async function run() {
    const accounts = connectedAccounts();
    if (accounts.length === 0) {
      setMessage({
        text: "Connect your Chess.com or Lichess account on the Accounts page first.",
        error: true,
      });
      return;
    }
    setRunning(true);
    setMessage(null);
    let games = 0;
    let mistakes = 0;
    try {
      for (const acc of accounts) {
        const s = await analyzeAccount(acc);
        if (!s) continue;
        games += s.gamesAnalyzed;
        mistakes += s.mistakesFound;
        if (s.cancelled) break;
      }
      setMessage({
        text:
          games === 0
            ? "No new games. Download recent ones on the Accounts page."
            : `${games} new game${games === 1 ? "" : "s"}, ${mistakes} moves to learn from.`,
      });
    } catch (e) {
      setMessage({ text: String(e), error: true });
    } finally {
      setRunning(false);
      onDone();
    }
  }
  return { running, progress, message, run };
}

export default function GamesPage({ onChanged }: { onChanged?: () => void }) {
  const [games, setGames] = useState<GameSummary[] | null>(null);
  const [more, setMore] = useState(false);
  const [query, setQuery] = useState("");
  const [q] = useDebouncedValue(query, 200);
  const [open, setOpen] = useState<GameSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (offset: number) => {
      try {
        const rows = await training.games(q, PAGE, offset);
        setMore(rows.length === PAGE);
        setGames((old) => (offset === 0 ? rows : [...(old ?? []), ...rows]));
        setError(null);
      } catch (e) {
        setError(String(e));
        setGames((old) => old ?? []);
      }
    },
    [q],
  );
  useEffect(() => {
    load(0);
  }, [load]);
  const analyse = useAnalyseNewGames(() => {
    load(0);
    onChanged?.();
  });

  if (open)
    return (
      <GameReview
        game={open}
        onExit={() => {
          setOpen(null);
          load(0);
        }}
      />
    );
  if (!games) return <Loader />;

  return (
    <Stack gap="lg">
      <PageHeader
        title="Games"
        text="Pick a game to see what decided it, move by move."
        right={
          <Group gap="xs" wrap="nowrap">
            <TextInput
              placeholder="Player or opening"
              aria-label="Search games"
              leftSection={<IconSearch size={16} />}
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
              w={210}
            />
            {analyse.running ? (
              <Button variant="default" onClick={() => training.cancelIngest()}>
                Stop
              </Button>
            ) : (
              <Button onClick={analyse.run}>Check for new games</Button>
            )}
          </Group>
        }
      />
      {analyse.running && <Progress value={analyse.progress} animated />}
      {analyse.message && (
        <Text c={analyse.message.error ? "red" : undefined}>{analyse.message.text}</Text>
      )}
      {error && <Text c="red">{error}</Text>}
      {games.length === 0 ? (
        <div className={classes.surface}>
          <Text>
            {q
              ? "No game matches that."
              : "No games yet. Play one on the Play tab, or connect an account on the Accounts page and check for new games."}
          </Text>
        </div>
      ) : (
        <div className={classes.list}>
          {games.map((g) => {
            const r = RESULT[outcome(g.result, g.color)];
            const opp = g.color === "white" ? g.black : g.white;
            const elo = g.color === "white" ? g.blackElo : g.whiteElo;
            return (
              <UnstyledButton key={g.id} className={classes.row} onClick={() => setOpen(g)}>
                <Badge color={r.color} variant="light" w={58} style={{ flex: "none" }}>
                  {r.label}
                </Badge>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <Text fw={550} component="span">
                    {opp || "Unknown"}
                  </Text>{" "}
                  <Text component="span" c="dimmed" size="sm">
                    {elo ?? ""}
                  </Text>
                  <Text size="sm" c="dimmed" lineClamp={1}>
                    As {g.color === "white" ? "White" : "Black"} · {g.opening ?? "Unknown opening"}
                  </Text>
                </span>
                <Text
                  size="sm"
                  c="dimmed"
                  style={{ flex: "none" }}
                  w={150}
                  ta="right"
                  visibleFrom="sm"
                >
                  {g.accuracy !== null
                    ? `${Math.round(g.accuracy)}% accuracy`
                    : g.blunders + g.mistakes === 0
                      ? "No serious mistakes"
                      : [
                          g.blunders ? `${g.blunders} blunder${g.blunders === 1 ? "" : "s"}` : null,
                          g.mistakes ? `${g.mistakes} mistake${g.mistakes === 1 ? "" : "s"}` : null,
                        ]
                          .filter(Boolean)
                          .join(", ")}
                </Text>
                <Text size="sm" c="dimmed" w={90} ta="right" style={{ flex: "none" }}>
                  {g.date ?? ""}
                </Text>
              </UnstyledButton>
            );
          })}
          {more && (
            <Button variant="subtle" fullWidth onClick={() => load(games.length)}>
              Show older games
            </Button>
          )}
        </div>
      )}
    </Stack>
  );
}
