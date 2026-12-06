// Practice → Studies: your Coach-made Lichess studies, the "Make me a lesson on…" box,
// and the weekly study settings.
import {
  ActionIcon,
  Alert,
  Anchor,
  Button,
  Card,
  Group,
  Loader,
  Select,
  Stack,
  Switch,
  Text,
  TextInput,
  Title,
  Tooltip,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconTrash } from "@tabler/icons-react";
import { open } from "@tauri-apps/plugin-dialog";
import { readTextFile } from "@tauri-apps/plugin-fs";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useAtom, useAtomValue } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { enginesAtom } from "@/state/atoms";
import type { LocalEngine } from "@/utils/engines";
import { LichessAuthError, studyUrl } from "@/utils/lichess/studies";
import { coachIngestSettingsAtom, type Mistake, type Study, training } from "@/utils/training";
import { useLichessLogin } from "./lichessLogin";
import {
  addMistakeChapters,
  engineAnalyse,
  growOpeningStudies,
  importPgnStudy,
  requestStudy,
  sendRepLine,
  weekKey,
} from "./studyBuilder";

export const studySettingsAtom = atomWithStorage("coach-study-settings", {
  weekly: true,
  /** 0 = Sunday … 6 = Saturday. */
  day: 1,
  lastWeek: "",
  lastGrow: "",
  /** Tie general topics to your London / Scandinavian (off: classic positions from any opening). */
  useMyOpenings: false,
});

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const KIND_LABEL: Record<string, string> = {
  mistakes: "Your mistakes",
  opening: "Opening",
  topic: "Topic",
};

function useEnginePath() {
  const ingest = useAtomValue(coachIngestSettingsAtom);
  const engines = useAtomValue(enginesAtom);
  return useMemo(() => {
    const local = (engines ?? []).filter((e): e is LocalEngine => e.type === "local");
    return (local.find((e) => e.id === ingest.engineId) ?? local[0])?.path ?? null;
  }, [engines, ingest.engineId]);
}

function errorText(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Runs on the Coach screen: the weekly mistake chapters (on or after the chosen day, once a week)
 * and new positions for your opening studies (once a day). Quiet unless something was sent.
 */
export function useAutoStudies() {
  const login = useLichessLogin();
  const [settings, setSettings] = useAtom(studySettingsAtom);
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current || !login.token || login.canWriteStudies !== true) return;
    ran.current = true;
    const token = login.token;
    const now = new Date();
    const week = weekKey(now, settings.day);
    const today = weekKey(now, now.getDay());
    (async () => {
      try {
        if (settings.weekly && settings.lastWeek !== week) {
          const r = await addMistakeChapters(token);
          setSettings((s) => ({ ...s, lastWeek: week }));
          if (r.sent > 0 && r.study.lichessId) {
            const id = r.study.lichessId;
            notifications.show({
              title: "This week's study is on Lichess",
              message: `${r.sent} new chapter${r.sent === 1 ? "" : "s"} in ${r.study.title}. Click to open.`,
              onClick: () => openUrl(studyUrl(id)),
              autoClose: 15000,
            });
          }
        }
        if (settings.lastGrow !== today) {
          const n = await growOpeningStudies(token);
          setSettings((s) => ({ ...s, lastGrow: today }));
          if (n > 0)
            notifications.show({
              title: "Opening studies updated",
              message: `${n} position${n === 1 ? "" : "s"} from your games were added.`,
            });
        }
      } catch (e) {
        if (!(e instanceof LichessAuthError)) console.warn("Coach studies:", e);
      }
    })();
  }, [login.token, login.canWriteStudies]);
}

export function SendMistakeToLichess({ mistake }: { mistake: Mistake }) {
  const login = useLichessLogin();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  if (!login.token || login.canWriteStudies === false) return null;
  return done ? (
    <Anchor size="xs" onClick={() => openUrl(done)}>
      Added. Open on Lichess
    </Anchor>
  ) : (
    <Button
      size="xs"
      variant="subtle"
      loading={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const r = await addMistakeChapters(login.token!, () => {}, [mistake]);
          if (r.study.lichessId) setDone(studyUrl(r.study.lichessId));
          if (r.failed.length) notifications.show({ color: "red", message: r.failed.join("\n") });
        } catch (e) {
          notifications.show({
            color: "red",
            title: "Couldn't send to Lichess",
            message: errorText(e),
          });
        } finally {
          setBusy(false);
        }
      }}
    >
      Send to Lichess
    </Button>
  );
}

/** Line editor: send this repertoire line to your opening study on Lichess (Stockfish-checked). */
export function SendLineToLichess({
  line,
  disabled,
}: {
  line: { name: string; side: "white" | "black"; moves: string };
  disabled?: boolean;
}) {
  const login = useLichessLogin();
  const enginePath = useEnginePath();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  if (!login.token || login.canWriteStudies === false) return null;
  if (done)
    return (
      <Anchor size="sm" onClick={() => openUrl(done)}>
        Sent. Open on Lichess
      </Anchor>
    );
  return (
    <Tooltip
      label={
        enginePath
          ? "Adds this line as a chapter you can practise"
          : "Add Stockfish under Engines first"
      }
    >
      <Button
        variant="light"
        loading={busy}
        disabled={disabled || !enginePath}
        onClick={async () => {
          setBusy(true);
          try {
            const r = await sendRepLine(login.token!, line, engineAnalyse(enginePath!));
            if (r.study.lichessId) setDone(studyUrl(r.study.lichessId));
            if (r.failed.length) notifications.show({ color: "red", message: r.failed.join("\n") });
          } catch (e) {
            notifications.show({
              color: "red",
              title: "Couldn't send to Lichess",
              message: errorText(e),
            });
          } finally {
            setBusy(false);
          }
        }}
      >
        Send to Lichess
      </Button>
    </Tooltip>
  );
}

/** Today screen: a line when a Coach study got new chapters in the last week. */
export function StudiesTodayLine() {
  const [study, setStudy] = useState<Study | null>(null);
  useEffect(() => {
    Promise.resolve()
      .then(() => training.studies())
      .then((all) => {
        const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
        const recent = all.find(
          (s) =>
            s.lichessId &&
            s.chapterCount > 0 &&
            s.updatedAt &&
            Date.parse(`${s.updatedAt.replace(" ", "T")}Z`) > weekAgo,
        );
        setStudy(recent ?? null);
      })
      .catch(() => setStudy(null));
  }, []);
  if (!study) return null;
  return (
    <Text size="sm">
      New on Lichess this week: {study.title} ({study.chapterCount} chapter
      {study.chapterCount === 1 ? "" : "s"}).{" "}
      <Anchor size="sm" onClick={() => openUrl(studyUrl(study.lichessId!))}>
        Practise it
      </Anchor>
    </Text>
  );
}

export default function StudiesPage() {
  const login = useLichessLogin();
  const enginePath = useEnginePath();
  const [settings, setSettings] = useAtom(studySettingsAtom);
  const [studies, setStudies] = useState<Study[] | null>(null);
  const [request, setRequest] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [username, setUsername] = useState("");
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [interactive, setInteractive] = useState(true);

  const reload = useCallback(() => {
    training
      .studies()
      .then(setStudies)
      .catch(() => setStudies([]));
  }, []);
  useEffect(reload, [reload]);

  async function run(task: (token: string) => Promise<string>) {
    if (!login.token) return;
    setBusy(true);
    setError(null);
    try {
      setStatus(await task(login.token));
    } catch (e) {
      setStatus(null);
      setError(errorText(e));
      if (e instanceof LichessAuthError) login.recheck();
    } finally {
      setBusy(false);
      reload();
    }
  }

  const ready = !!login.token && login.canWriteStudies === true;

  return (
    <Stack maw={720}>
      {!login.token ? (
        <Card withBorder>
          <Stack gap="xs">
            <Text size="sm">
              Connect your Lichess account so Coach can make private studies you can practise on
              your phone. No API key needed: you log in on Lichess and allow study access.
            </Text>
            <Group align="end">
              <TextInput
                label="Lichess username"
                value={username}
                onChange={(e) => setUsername(e.currentTarget.value)}
              />
              <Button disabled={!username.trim()} onClick={() => login.connect(username)}>
                Connect Lichess
              </Button>
            </Group>
          </Stack>
        </Card>
      ) : login.canWriteStudies === null ? (
        <Group gap="xs">
          <Loader size="xs" />
          <Text size="sm" c="dimmed">
            Checking your Lichess login…
          </Text>
        </Group>
      ) : login.canWriteStudies === false ? (
        <Alert color="yellow" title="Lichess needs one more login">
          <Stack gap="xs">
            <Text size="sm">
              Your saved Lichess login can't write studies yet. Log in again and allow study access;
              Coach then keeps your studies private.
            </Text>
            <Group>
              <Button size="xs" onClick={() => login.connect(login.username ?? "")}>
                Reconnect Lichess
              </Button>
              <Button size="xs" variant="subtle" onClick={login.recheck}>
                I've logged in
              </Button>
            </Group>
          </Stack>
        </Alert>
      ) : null}

      <Card withBorder>
        <Stack gap="xs">
          <Title order={5}>Make me a lesson on…</Title>
          <Group align="start" wrap="nowrap">
            <TextInput
              style={{ flex: 1 }}
              placeholder="the Jobava London, or rook endgames, or pins"
              value={request}
              onChange={(e) => setRequest(e.currentTarget.value)}
              onKeyDown={(e) => e.key === "Enter" && request.trim() && ready && !busy && make()}
              disabled={!ready || busy}
            />
            <Button disabled={!ready || busy || !request.trim() || !enginePath} onClick={make}>
              Make study
            </Button>
          </Group>
          <Switch
            size="xs"
            label="Use my openings for general topics (London, Scandinavian)"
            checked={settings.useMyOpenings ?? false}
            onChange={(e) => {
              const useMyOpenings = e.currentTarget.checked;
              setSettings((s) => ({ ...s, useMyOpenings }));
            }}
            disabled={busy}
          />
          {!enginePath && (
            <Text size="xs" c="dimmed">
              Add Stockfish under Engines first: every line is checked before it's sent.
            </Text>
          )}
          {busy && (
            <Group gap="xs">
              <Loader size="xs" />
              <Text size="sm">{status ?? "Working…"}</Text>
            </Group>
          )}
          {!busy && status && (
            <Text size="sm" c="teal">
              {status}
            </Text>
          )}
          {error && (
            <Text size="sm" c="red">
              {error}
            </Text>
          )}
        </Stack>
      </Card>

      <Card withBorder>
        <Stack gap="xs">
          <Group justify="space-between">
            <Switch
              label="New chapters from your mistakes every week"
              checked={settings.weekly}
              onChange={(e) => {
                const weekly = e.currentTarget.checked;
                setSettings((s) => ({ ...s, weekly }));
              }}
            />
            <Select
              w={140}
              size="xs"
              data={DAYS.map((d, i) => ({ value: String(i), label: d }))}
              value={String(settings.day)}
              onChange={(v) => v && setSettings((s) => ({ ...s, day: Number(v) }))}
              disabled={!settings.weekly}
            />
          </Group>
          <Group>
            <Button
              size="xs"
              variant="light"
              disabled={!ready || busy}
              onClick={() =>
                run(async (token) => {
                  const r = await addMistakeChapters(token, setStatus);
                  return r.sent > 0
                    ? `Added ${r.sent} chapter${r.sent === 1 ? "" : "s"} to ${r.study.title}.`
                    : "No new mistakes to add yet.";
                })
              }
            >
              Add my newest mistakes now
            </Button>
          </Group>
        </Stack>
      </Card>

      <Card withBorder>
        <Stack gap="xs">
          <Title order={5}>Your own PGN</Title>
          <Text size="sm" c="dimmed">
            Have a course or book as a PGN file? Coach makes it a private study, one chapter per
            game (up to 64).
          </Text>
          <Group>
            <Switch
              label="Interactive lesson (you play the moves)"
              checked={interactive}
              onChange={(e) => setInteractive(e.currentTarget.checked)}
            />
            <Button
              size="xs"
              variant="light"
              disabled={!ready || busy}
              onClick={async () => {
                const file = (await open({
                  multiple: false,
                  filters: [{ name: "PGN file", extensions: ["pgn"] }],
                })) as string | null;
                if (!file) return;
                const name = file.split(/[\\/]/).pop() ?? "Imported.pgn";
                run(async (token) => {
                  setStatus("Reading the file…");
                  const text = await readTextFile(file);
                  const r = await importPgnStudy(token, name, text, interactive, setStatus);
                  if (r.study.lichessId)
                    openUrl(studyUrl(r.study.lichessId)).catch(() => undefined);
                  const extra =
                    r.total > r.sent
                      ? ` (${r.total - r.sent} not sent: Lichess allows 64 chapters, or a game didn't import)`
                      : "";
                  return `${r.study.title}: ${r.sent} chapter${r.sent === 1 ? "" : "s"} sent${extra}.`;
                });
              }}
            >
              Import PGN file
            </Button>
          </Group>
        </Stack>
      </Card>

      {studies === null ? (
        <Loader size="sm" />
      ) : studies.length === 0 ? (
        <Text size="sm" c="dimmed">
          No studies yet. Ask for a lesson above, or add your newest mistakes.
        </Text>
      ) : (
        <Stack gap="xs">
          {studies.map((s) => (
            <Card key={s.id} withBorder padding="sm">
              <Group justify="space-between" wrap="nowrap">
                <Stack gap={0}>
                  <Text fw={600}>{s.title}</Text>
                  <Text size="xs" c="dimmed">
                    {KIND_LABEL[s.kind] ?? s.kind} · {s.chapterCount} chapter
                    {s.chapterCount === 1 ? "" : "s"}
                    {s.kind === "opening" ? " · grows with your games" : ""}
                  </Text>
                </Stack>
                <Group gap="xs" wrap="nowrap">
                  {s.lichessId && (
                    <Button
                      size="xs"
                      variant="light"
                      onClick={() => openUrl(studyUrl(s.lichessId!))}
                    >
                      Open on Lichess
                    </Button>
                  )}
                  {confirmId === s.id ? (
                    <Group gap={4} wrap="nowrap">
                      <Text size="xs">Remove from Coach? It stays on Lichess.</Text>
                      <Button
                        size="xs"
                        color="red"
                        variant="light"
                        onClick={async () => {
                          await training.studyDelete(s.id!);
                          setConfirmId(null);
                          reload();
                        }}
                      >
                        Remove
                      </Button>
                      <Button size="xs" variant="subtle" onClick={() => setConfirmId(null)}>
                        Keep
                      </Button>
                    </Group>
                  ) : (
                    <Tooltip label="Remove from Coach (the study stays on Lichess)">
                      <ActionIcon variant="subtle" color="gray" onClick={() => setConfirmId(s.id)}>
                        <IconTrash size="1rem" />
                      </ActionIcon>
                    </Tooltip>
                  )}
                </Group>
              </Group>
            </Card>
          ))}
        </Stack>
      )}
    </Stack>
  );

  function make() {
    const text = request.trim();
    if (!enginePath || !text) return;
    run(async (token) => {
      const r = await requestStudy(token, text, engineAnalyse(enginePath), setStatus, {
        useMyOpenings: settings.useMyOpenings ?? false,
      });
      setRequest("");
      const extra =
        r.dropped > 0
          ? ` (${r.dropped} line${r.dropped === 1 ? "" : "s"} failed the Stockfish check and were left out)`
          : "";
      if (r.study.lichessId) openUrl(studyUrl(r.study.lichessId)).catch(() => undefined);
      return `${r.study.title}: ${r.sent} chapter${r.sent === 1 ? "" : "s"} sent${extra}.`;
    });
  }
}
