// On Home: the book you are in, and the positions waiting for review.
import { Button, Group, Text } from "@mantine/core";
import coach from "@/components/coach/Coach.module.css";
import { dueNotes, ownBooks, readings, useStore } from "./data";
import type { Place } from "./Library";
import { CAPABLANCA } from "./shelf";

export default function HubStrip({
  onBook,
  onReview,
}: {
  onBook: (p: Place) => void;
  onReview: () => void;
}) {
  useStore();
  const mine = new Set([CAPABLANCA.id, ...ownBooks().map((b) => b.id)]);
  const last = readings().find((r) => mine.has(r.id));
  const due = dueNotes().length;
  if (!last && !due) return null;
  return (
    <div className={coach.surface} style={{ marginTop: 24 }}>
      {last && (
        <Group justify="space-between" gap="sm">
          <div>
            <Text fw={500} fz={18}>
              {last.title}
            </Text>
            <Text c="dimmed">{last.label}</Text>
          </div>
          <Button variant="default" onClick={() => onBook({ id: last.id, at: last.at })}>
            Continue reading
          </Button>
        </Group>
      )}
      {due > 0 && (
        <Group justify="space-between" gap="sm" mt={last ? "md" : 0}>
          <Text fw={500} fz={18}>
            {due} {due === 1 ? "position" : "positions"} from your notebook
          </Text>
          <Button variant="default" onClick={onReview}>
            Review
          </Button>
        </Group>
      )}
    </div>
  );
}
