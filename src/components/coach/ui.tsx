// Small building blocks shared by the Coach screens.
import { Button, Group, Text, Title, UnstyledButton } from "@mantine/core";
import { IconArrowLeft } from "@tabler/icons-react";
import type { ReactNode } from "react";
import classes from "./Coach.module.css";

const pieceImages = import.meta.glob<string>("@/assets/club/piece-*.webp", {
  eager: true,
  import: "default",
});

/** A carved wooden piece, such as "knight-black", to tell tiles apart at a glance. */
export function Piece({ name, height = 72 }: { name: string; height?: number }) {
  const src = Object.entries(pieceImages).find(([k]) => k.endsWith(`piece-${name}.webp`))?.[1];
  return src ? (
    <span className={classes.pieceBox}>
      <img src={src} height={height} alt="" />
    </span>
  ) : null;
}

export function BackButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button
      variant="subtle"
      color="gray"
      size="compact-md"
      ml={-8}
      mb={6}
      leftSection={<IconArrowLeft size={16} />}
      onClick={onClick}
    >
      {label}
    </Button>
  );
}

export function PageHeader({
  title,
  text,
  right,
  onBack,
  backLabel = "Back",
}: {
  title: string;
  text?: ReactNode;
  right?: ReactNode;
  onBack?: () => void;
  backLabel?: string;
}) {
  return (
    <div>
      {onBack && <BackButton label={backLabel} onClick={onBack} />}
      <Group
        justify="space-between"
        align="flex-start"
        wrap="nowrap"
        gap="lg"
        className={classes.pageHeader}
      >
        <div>
          <Title order={2} fz={34} fw={500} lh={1.15}>
            {title}
          </Title>
          {text && (
            <Text c="dimmed" mt={4} maw={640}>
              {text}
            </Text>
          )}
        </div>
        {right}
      </Group>
    </div>
  );
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <Group justify="space-between" mb="xs">
      <Title order={3} fz={21} fw={500}>
        {children}
      </Title>
      {right}
    </Group>
  );
}

/** A clickable move list: `at` is the number of moves shown on the board. */
export function MoveList({
  sans,
  at,
  onSelect,
  startPly = 0,
  suffix,
}: {
  sans: string[];
  at: number;
  onSelect: (at: number) => void;
  /** Half-moves before the first one, for the move numbers. */
  startPly?: number;
  suffix?: (k: number) => ReactNode;
}) {
  return (
    <div className={classes.moves}>
      {sans.map((san, k) => {
        const ply = startPly + k;
        const no = Math.floor(ply / 2) + 1;
        return (
          <span key={`${k}-${san}`} style={{ display: "inline-flex" }}>
            {(ply % 2 === 0 || k === 0) && (
              <span className={classes.moveNo}>
                {no}
                {ply % 2 === 0 ? "." : "..."}
              </span>
            )}
            <UnstyledButton
              className={classes.move}
              data-active={at === k + 1 || undefined}
              onClick={() => onSelect(k + 1)}
            >
              {san}
              {suffix?.(k)}
            </UnstyledButton>
          </span>
        );
      })}
    </div>
  );
}

/** Half-moves played before a position (for numbering lines that start in the middle). */
export function plyOf(fen: string): number {
  const f = fen.split(" ");
  return (Math.max(1, Number(f[5]) || 1) - 1) * 2 + (f[1] === "b" ? 1 : 0);
}
