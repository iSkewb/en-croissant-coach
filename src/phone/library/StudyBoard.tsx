// The board beside a book: step through the book's moves, try your own, ask the engine or Coach,
// and keep the position in your notebook.
import { ActionIcon, Button, Group, Loader, Switch, Text } from "@mantine/core";
import {
  IconArrowsUpDown,
  IconChevronLeft,
  IconChevronRight,
  IconMessageCircle,
  IconNotebook,
  IconPencil,
} from "@tabler/icons-react";
import { useAtom } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { useEffect, useMemo, useState } from "react";
import AskCoach from "@/components/coach/games/AskCoach";
import { MistakeBoard } from "@/components/coach/MistakeBoard";
import { MoveList, plyOf } from "@/components/coach/ui";
import { positionFromFen } from "@/utils/chessops";
import type { DrillLine } from "@/utils/training";
import { analyse } from "../engine";
import { type Line, replay } from "./book";
import type { Source, Topic } from "./data";
import classes from "./Library.module.css";
import { PositionEditor } from "./MiniBoard";
import NoteForm from "./NoteForm";

const engineOnAtom = atomWithStorage("coach-study-engine", false);
const DEPTH = 16;

export function evalText(l: DrillLine, turn: "white" | "black"): string {
  const s = turn === "white" ? 1 : -1;
  if (l.mate !== null) return `${l.mate * s > 0 ? "White" : "Black"} mates in ${Math.abs(l.mate)}`;
  const cp = l.cp * s;
  return `${cp > 0 ? "+" : ""}${(cp / 100).toFixed(1)}`;
}

function EngineLines({ fen }: { fen: string }) {
  const [found, setFound] = useState<{ fen: string; lines: DrillLine[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [pos] = positionFromFen(fen);
  useEffect(() => {
    let live = true;
    setFailed(false);
    // Stepping quickly through a line should not queue a search for every move.
    const t = setTimeout(() => {
      analyse(fen, DEPTH, 2)
        .then((lines) => live && setFound({ fen, lines }))
        .catch(() => live && setFailed(true));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [fen]);
  if (!pos)
    return (
      <Text size="sm" c="dimmed">
        This diagram shows only part of a position, so there is nothing to calculate.
      </Text>
    );
  if (failed) return <Text size="sm">The engine did not answer.</Text>;
  if (found?.fen !== fen) return <Loader size="xs" />;
  if (!found.lines.length)
    return <Text size="sm">{pos.isCheckmate() ? "Checkmate." : "The game is over here."}</Text>;
  return (
    <div>
      {found.lines.map((l) => (
        <Text key={l.pvUci[0]} size="sm" lineClamp={1}>
          <b>{evalText(l, pos.turn)}</b> {l.pvSan.slice(0, 8).join(" ")}
        </Text>
      ))}
    </div>
  );
}

/** Brings a form that just opened into view. */
const show = (el: HTMLElement | null) => {
  el?.scrollIntoView({ block: "nearest" });
};

export default function StudyBoard({
  line,
  onLine,
  side,
  onSide,
  source,
  topic,
  title,
  onFix,
}: {
  line: Line;
  onLine: (l: Line) => void;
  side: "white" | "black";
  onSide: (s: "white" | "black") => void;
  source: Source | null;
  topic: Topic;
  /** Suggested title of a note. */
  title: string;
  /** Present when the start position can be corrected (it was read from a picture). */
  onFix?: (fen: string) => void;
}) {
  const [engine, setEngine] = useAtom(engineOnAtom);
  const [panel, setPanel] = useState<"ask" | "note" | "fix" | null>(null);
  const [saved, setSaved] = useState(false);
  const all = useMemo(() => replay(line, line.moves.length), [line]);
  const { fen } = useMemo(() => replay(line), [line]);
  const total = all.san.length;
  const at = Math.min(line.at, total);
  const go = (k: number) => onLine({ ...line, at: Math.max(0, Math.min(total, k)) });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.matches?.("input, textarea, select")) return;
      const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      const to = at + step;
      if (to >= 0 && to <= total) onLine({ ...line, at: to });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [line, at, total, onLine]);
  useEffect(() => setSaved(false), [fen]);

  const play = (uci: string) => {
    const same = all.uci[at] === uci;
    onLine({
      ...line,
      moves: same ? line.moves : [...all.uci.slice(0, at), uci],
      at: at + 1,
    });
  };
  const toggle = (p: typeof panel) => setPanel((old) => (old === p ? null : p));

  if (panel === "fix" && onFix)
    return (
      <PositionEditor
        fen={line.start}
        side={side}
        onCancel={() => setPanel(null)}
        onSave={(f) => {
          onFix(f);
          setPanel(null);
        }}
      />
    );
  return (
    <>
      <div className={classes.boardBox}>
        <MistakeBoard
          fen={fen}
          orientation={side}
          onMove={play}
          lastMove={at > 0 ? all.uci[at - 1] : null}
        />
      </div>
      <Group justify="space-between" wrap="nowrap" gap="xs">
        <Group gap={6} wrap="nowrap">
          <ActionIcon
            variant="default"
            size={44}
            aria-label="Back one move"
            disabled={at === 0}
            onClick={() => go(at - 1)}
          >
            <IconChevronLeft />
          </ActionIcon>
          <ActionIcon
            variant="default"
            size={44}
            aria-label="Forward one move"
            disabled={at >= total}
            onClick={() => go(at + 1)}
          >
            <IconChevronRight />
          </ActionIcon>
          <ActionIcon
            variant="subtle"
            color="gray"
            size={44}
            aria-label="Turn the board"
            onClick={() => onSide(side === "white" ? "black" : "white")}
          >
            <IconArrowsUpDown size={20} />
          </ActionIcon>
          {onFix && (
            <ActionIcon
              variant="subtle"
              color="gray"
              size={44}
              aria-label="Correct this position"
              onClick={() => toggle("fix")}
            >
              <IconPencil size={20} />
            </ActionIcon>
          )}
        </Group>
        <Group gap={6} wrap="nowrap">
          <Button
            variant={panel === "ask" ? "light" : "subtle"}
            px="xs"
            h={44}
            leftSection={<IconMessageCircle size={18} />}
            onClick={() => toggle("ask")}
          >
            Ask
          </Button>
          <Button
            variant={panel === "note" ? "light" : "subtle"}
            px="xs"
            h={44}
            leftSection={<IconNotebook size={18} />}
            onClick={() => toggle("note")}
          >
            {saved ? "Saved" : "Save"}
          </Button>
        </Group>
      </Group>
      {total > 0 && (
        <div className={classes.lineMoves}>
          <MoveList sans={all.san} at={at} onSelect={go} startPly={plyOf(line.start)} />
        </div>
      )}
      <Group gap="sm" align="flex-start" wrap="nowrap">
        <Switch
          label="Engine"
          checked={engine}
          onChange={(e) => setEngine(e.currentTarget.checked)}
        />
        <div style={{ flex: 1, minWidth: 0 }}>{engine && <EngineLines fen={fen} />}</div>
      </Group>
      {panel === "ask" && (
        <div data-panel ref={show}>
          <AskCoach fen={fen} side={side} movesBefore={all.san.slice(0, at)} />
        </div>
      )}
      {panel === "note" && (
        <div data-panel ref={show}>
          <NoteForm
            start={{
              title,
              topic,
              fen,
              side,
              answer: all.uci[at] ?? null,
              source,
            }}
            onDone={(ok) => {
              setPanel(null);
              setSaved(ok);
            }}
          />
        </div>
      )}
    </>
  );
}
