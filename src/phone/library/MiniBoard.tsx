// Boards you look at (diagrams, note cards) and a board you can correct square by square.
import { Button, Group, SegmentedControl, Stack, Text } from "@mantine/core";
import { IconEraser } from "@tabler/icons-react";
import { useMemo, useState } from "react";
import { makeFen, parseFen } from "chessops/fen";
import type { Color, Piece as BoardPiece, Role } from "chessops/types";
import { positionFromFen } from "@/utils/chessops";
import classes from "./Library.module.css";

const ROLES: Role[] = ["king", "queen", "rook", "bishop", "knight", "pawn"];

function squares(fen: string, side: "white" | "black") {
  const board = parseFen(fen).unwrap(
    (s) => s.board,
    () => null,
  );
  return Array.from({ length: 64 }, (_, i) => {
    const row = side === "white" ? 7 - (i >> 3) : i >> 3;
    const file = side === "white" ? i & 7 : 7 - (i & 7);
    const square = row * 8 + file;
    return { square, dark: (row + file) % 2 === 0, piece: board?.get(square) };
  });
}

/** The piece pictures are styled for boards ("cg-wrap piece.white.king"). */
const PieceArt = ({ piece }: { piece: BoardPiece }) => {
  const Tag = "piece" as unknown as "span";
  return <Tag className={`${piece.role} ${piece.color}`} />;
};

export function MiniBoard({ fen, side = "white" }: { fen: string; side?: "white" | "black" }) {
  const list = useMemo(() => squares(fen, side), [fen, side]);
  return (
    <span className="cg-wrap" style={{ display: "block" }}>
      <span className={classes.mini}>
        {list.map((s) => (
          <span key={s.square} data-dark={s.dark || undefined}>
            {s.piece && <PieceArt piece={s.piece} />}
          </span>
        ))}
      </span>
    </span>
  );
}

const FILES = "abcdefgh";

export function PositionEditor({
  fen,
  side,
  onSave,
  onCancel,
}: {
  fen: string;
  side: "white" | "black";
  onSave: (fen: string) => void;
  onCancel: () => void;
}) {
  const [now, setNow] = useState(fen);
  const [hand, setHand] = useState<BoardPiece | null>({ role: "pawn", color: "white" });
  const setup = parseFen(now).unwrap();
  const [pos] = positionFromFen(now);

  const change = (f: (s: typeof setup) => void) => {
    const s = parseFen(now).unwrap();
    f(s);
    // Rights that no longer fit the pieces would make the position illegal.
    for (const sq of s.castlingRights) {
      const home = sq < 8 ? 4 : 60;
      if (s.board.get(sq)?.role !== "rook" || s.board.get(home)?.role !== "king")
        s.castlingRights = s.castlingRights.without(sq);
    }
    s.epSquare = undefined;
    setNow(makeFen(s));
  };
  const put = (square: number) =>
    change((s) => {
      const old = s.board.get(square);
      s.board.take(square);
      if (hand && !(old?.role === hand.role && old.color === hand.color)) s.board.set(square, hand);
    });

  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">
        Pick a piece, then tap the squares it stands on. Tap again to take it off.
      </Text>
      <div className="cg-wrap" style={{ width: "min(100%, var(--board-width))", margin: "0 auto" }}>
        <div className={classes.mini}>
          {squares(now, side).map((s) => (
            <button
              key={s.square}
              type="button"
              className={classes.square}
              data-dark={s.dark || undefined}
              aria-label={`${FILES[s.square & 7]}${(s.square >> 3) + 1}${s.piece ? `, ${s.piece.color} ${s.piece.role}` : ""}`}
              onClick={() => put(s.square)}
            >
              {s.piece && <PieceArt piece={s.piece} />}
            </button>
          ))}
        </div>
      </div>
      <div className={`${classes.palette} cg-wrap`} style={{ height: "auto" }}>
        {(["white", "black"] as Color[]).flatMap((color) => [
          ...ROLES.map((role) => (
            <button
              key={`${color}-${role}`}
              type="button"
              aria-label={`${color} ${role}`}
              data-active={(hand?.role === role && hand.color === color) || undefined}
              onClick={() => setHand({ role, color })}
            >
              <PieceArt piece={{ role, color }} />
            </button>
          )),
          color === "white" ? (
            <button
              key="empty"
              type="button"
              aria-label="Clear a square"
              data-active={hand === null || undefined}
              onClick={() => setHand(null)}
            >
              <IconEraser size={20} />
            </button>
          ) : (
            <span key="gap" />
          ),
        ])}
      </div>
      <Group justify="space-between">
        <SegmentedControl
          value={setup.turn}
          onChange={(v) => change((s) => (s.turn = v as Color))}
          data={[
            { value: "white", label: "White to move" },
            { value: "black", label: "Black to move" },
          ]}
        />
        <Group gap="xs">
          <Button variant="default" onClick={onCancel}>
            Cancel
          </Button>
          <Button onClick={() => onSave(now)} disabled={!pos}>
            Use this position
          </Button>
        </Group>
      </Group>
      {!pos && (
        <Text size="sm" c="dimmed">
          Not a legal position yet: each side needs one king, and the side that just moved can't be
          in check.
        </Text>
      )}
    </Stack>
  );
}
