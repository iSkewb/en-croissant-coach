import { Button, Group, Select, Stack, Switch, Textarea, TextInput } from "@mantine/core";
import { useState } from "react";
import { replay } from "./book";
import { day, newId, type Note, saveNote, type Topic, TOPICS } from "./data";

/** Write or change a note. `start` holds what is known already; with an id, it is an old note. */
export default function NoteForm({
  start,
  onDone,
}: {
  start: Partial<Note>;
  onDone: (saved: boolean) => void;
}) {
  const [title, setTitle] = useState(start.title ?? "");
  const [text, setText] = useState(start.text ?? "");
  const [topic, setTopic] = useState<Topic>(start.topic ?? "General");
  const answer = start.fen && start.answer ? start.answer : null;
  const [review, setReview] = useState(start.id ? !!start.due : true);
  const san = answer ? replay({ start: start.fen!, moves: [answer], at: 1 }).san[0] : null;

  async function save() {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    await saveNote({
      id: start.id ?? newId(),
      created: start.created ?? new Date().toISOString(),
      title: title.trim() || text.trim().slice(0, 50) || "Position",
      text: text.trim(),
      topic,
      fen: start.fen ?? null,
      side: start.side ?? "white",
      answer,
      source: start.source ?? null,
      level: start.level ?? 0,
      due: answer && review ? (start.due ?? day(tomorrow)) : null,
    });
    onDone(true);
  }
  return (
    <Stack gap="sm">
      <TextInput label="Title" value={title} onChange={(e) => setTitle(e.currentTarget.value)} />
      <Textarea
        label="What to remember"
        placeholder="In your own words"
        autosize
        minRows={2}
        value={text}
        onChange={(e) => setText(e.currentTarget.value)}
      />
      <Select
        label="Topic"
        data={[...TOPICS]}
        value={topic}
        allowDeselect={false}
        onChange={(v) => v && setTopic(v as Topic)}
      />
      {san && (
        <Switch
          label={`Quiz me on it later (find ${san})`}
          checked={review}
          onChange={(e) => setReview(e.currentTarget.checked)}
        />
      )}
      <Group gap="xs">
        <Button onClick={save} disabled={!title.trim() && !text.trim() && !start.fen}>
          Save to notebook
        </Button>
        <Button variant="subtle" color="gray" onClick={() => onDone(false)}>
          Cancel
        </Button>
      </Group>
    </Stack>
  );
}
