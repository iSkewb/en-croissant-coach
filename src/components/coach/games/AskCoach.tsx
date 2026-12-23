// Ask Coach: questions about the position on the board. Stockfish checks the position and every
// move you name before Claude puts the answer into words.
import { ActionIcon, Group, Loader, Stack, Text, TextInput, UnstyledButton } from "@mantine/core";
import { IconArrowUp } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { type AskTurn, training } from "@/utils/training";
import classes from "../Coach.module.css";
import { useCoachEnginePath } from "../useEnginePath";

export default function AskCoach({
  fen,
  side,
  playedUci = null,
  movesBefore = [],
  suggestions = ["What is the plan here?", "What is my opponent threatening?"],
}: {
  fen: string;
  side: "white" | "black";
  playedUci?: string | null;
  movesBefore?: string[];
  suggestions?: string[];
}) {
  const enginePath = useCoachEnginePath();
  const [text, setText] = useState("");
  const [turns, setTurns] = useState<(AskTurn & { fen: string })[]>([]);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function ask(q: string) {
    const question = q.trim();
    if (!question || pending || !enginePath) return;
    setPending(question);
    setError(null);
    setText("");
    try {
      const answer = await training.ask({
        enginePath,
        fen,
        side,
        playedUci,
        movesBefore,
        question,
        // Earlier questions only help when they were about this position.
        history: turns
          .filter((t) => t.fen === fen)
          .map((t) => ({ question: t.question, answer: t.answer })),
      });
      if (alive.current) setTurns((t) => [...t, { question, answer, fen }]);
    } catch (e) {
      if (!alive.current) return;
      setError(String(e));
      setText(question);
    } finally {
      if (alive.current) setPending(null);
    }
  }

  if (!enginePath)
    return (
      <Text size="sm" c="dimmed">
        Add an engine on the Engines page to ask about positions. The coach checks every answer with
        it.
      </Text>
    );
  return (
    <Stack gap="sm">
      {turns.map((t, k) => (
        <div key={`${k}-${t.question}`}>
          <Text size="sm" c="dimmed">
            {t.question}
          </Text>
          <Text style={{ whiteSpace: "pre-wrap", lineHeight: 1.55 }}>{t.answer}</Text>
        </div>
      ))}
      {pending && (
        <div>
          <Text size="sm" c="dimmed">
            {pending}
          </Text>
          <Group gap="xs">
            <Loader size="xs" />
            <Text size="sm">Checking the position…</Text>
          </Group>
        </div>
      )}
      {error && (
        <Text size="sm" c="red">
          {error}
        </Text>
      )}
      {!pending && turns.length === 0 && (
        <Stack gap={4}>
          {suggestions.map((s) => (
            <UnstyledButton
              key={s}
              className={classes.option}
              style={{ padding: "8px 12px", fontSize: 14 }}
              onClick={() => ask(s)}
            >
              {s}
            </UnstyledButton>
          ))}
        </Stack>
      )}
      <TextInput
        placeholder="Ask about this position"
        aria-label="Ask about this position"
        value={text}
        onChange={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") ask(text);
        }}
        rightSection={
          <ActionIcon
            variant="filled"
            color="blue"
            aria-label="Ask"
            disabled={!text.trim() || !!pending}
            onClick={() => ask(text)}
          >
            <IconArrowUp size={16} />
          </ActionIcon>
        }
      />
    </Stack>
  );
}
