// "Your books": the classic that comes with the app, and the PDFs and PGNs you add.
import {
  ActionIcon,
  Alert,
  Button,
  Collapse,
  FileButton,
  Group,
  Menu,
  Stack,
  Text,
  Textarea,
  TextInput,
  UnstyledButton,
} from "@mantine/core";
import { IconDots, IconPlus } from "@tabler/icons-react";
import { useState } from "react";
import coach from "@/components/coach/Coach.module.css";
import { SectionTitle } from "@/components/coach/ui";
import { bookFromPgn } from "./book";
import BookReader from "./BookReader";
import { newId, ownBooks, type OwnBook, reading, removeBook, saveBook, useStore } from "./data";
import { deleteFile, saveFile } from "./files";
import classes from "./Library.module.css";
import PdfReader from "./PdfReader";
import { CAPABLANCA } from "./shelf";

export type Place = { id: string; at?: number };

/** A book open on the page. */
export function LibraryBook({ place, onBack }: { place: Place; onBack: () => void }) {
  if (place.id === CAPABLANCA.id) return <BookReader id={place.id} at={place.at} onBack={onBack} />;
  const own = ownBooks().find((b) => b.id === place.id);
  if (!own)
    return (
      <Stack align="flex-start">
        <Text>This book is no longer in your library.</Text>
        <Button onClick={onBack}>Back to Learn</Button>
      </Stack>
    );
  return own.kind === "pdf" ? (
    <PdfReader own={own} at={place.at} onBack={onBack} />
  ) : (
    <BookReader id={own.id} own={own} at={place.at} onBack={onBack} />
  );
}

function BookCard({
  id,
  kind,
  title,
  text,
  onOpen,
  own,
}: {
  id: string;
  kind: string;
  title: string;
  text: string;
  onOpen: () => void;
  own?: OwnBook;
}) {
  const [mode, setMode] = useState<"rename" | "remove" | null>(null);
  const [name, setName] = useState(title);
  if (own && mode === "rename")
    return (
      <form
        className={coach.tile}
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) void saveBook({ ...own, title: name.trim() });
          setMode(null);
        }}
      >
        <TextInput
          label="Title"
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
          mb="sm"
        />
        <Button type="submit">Save title</Button>
      </form>
    );
  if (own && mode === "remove")
    return (
      <div className={coach.tile}>
        <Text mb="sm">Remove {title} from all your devices? Your notes stay.</Text>
        <Group gap="xs">
          <Button
            color="red"
            onClick={() => {
              void deleteFile(own.id, own.asset).catch(() => {});
              void removeBook(own.id);
            }}
          >
            Remove
          </Button>
          <Button variant="default" onClick={() => setMode(null)}>
            Keep
          </Button>
        </Group>
      </div>
    );
  return (
    <div className={coach.tile} style={{ position: "relative" }}>
      <UnstyledButton onClick={onOpen} data-testid={`book-${id}`} w="100%">
        <Group wrap="nowrap" align="center" gap="md">
          <span className={classes.spine} aria-hidden="true">
            {kind}
          </span>
          <span style={{ minWidth: 0, paddingRight: own ? 28 : 0 }}>
            <Text fw={500} fz={20} lineClamp={2}>
              {title}
            </Text>
            <Text c="dimmed" lh={1.4}>
              {text}
            </Text>
          </span>
        </Group>
      </UnstyledButton>
      {own && (
        <Menu position="bottom-end">
          <Menu.Target>
            <ActionIcon
              variant="subtle"
              color="gray"
              size={40}
              aria-label={`Options for ${title}`}
              style={{ position: "absolute", top: 6, right: 6 }}
            >
              <IconDots size={20} />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item onClick={() => setMode("rename")}>Change title</Menu.Item>
            <Menu.Item onClick={() => setMode("remove")}>Remove</Menu.Item>
          </Menu.Dropdown>
        </Menu>
      )}
    </div>
  );
}

const where = (id: string, fallback: string) => {
  const r = reading(id);
  if (!r) return fallback;
  return r.label.startsWith("Page ") ? `${r.label} of ${r.of}` : r.label;
};

export function LibraryShelf({ onOpen }: { onOpen: (p: Place) => void }) {
  useStore();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [paste, setPaste] = useState(false);
  const [text, setText] = useState("");
  const [title, setTitle] = useState("");

  async function add(name: string, data: ArrayBuffer) {
    setBusy(true);
    setMessage(null);
    try {
      const pdf = new TextDecoder().decode(data.slice(0, 1024)).includes("%PDF-");
      const id = newId();
      if (!pdf && !bookFromPgn(id, name, new TextDecoder().decode(data)).chapters.length)
        throw new Error("That is neither a PDF nor a PGN with games in it.");
      const { asset, problem } = await saveFile(id, data, pdf ? "application/pdf" : "text/plain");
      await saveBook({
        id,
        kind: pdf ? "pdf" : "pgn",
        title: name,
        asset,
        added: new Date().toISOString(),
      });
      if (problem) setMessage(`${name} was added. ${problem}`);
      setPaste(false);
      setText("");
      setTitle("");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <SectionTitle
        right={
          <Group gap="xs">
            <Button variant="subtle" onClick={() => setPaste(!paste)}>
              Paste a PGN
            </Button>
            <FileButton
              accept="application/pdf,.pdf,.pgn"
              onChange={(f) => {
                if (f)
                  void f
                    .arrayBuffer()
                    .then((d) =>
                      add(f.name.replace(/\.(pdf|pgn)$/i, "").replaceAll(/[_]+/g, " "), d),
                    );
              }}
            >
              {(p) => (
                <Button {...p} loading={busy} leftSection={<IconPlus size={18} />}>
                  Add a book
                </Button>
              )}
            </FileButton>
          </Group>
        }
      >
        Your books
      </SectionTitle>
      <Collapse expanded={paste}>
        <Stack gap="sm" mb="md" maw={640}>
          <TextInput
            label="Title"
            value={title}
            onChange={(e) => setTitle(e.currentTarget.value)}
          />
          <Textarea
            label="PGN"
            description="One game or many, with or without comments."
            autosize
            minRows={4}
            maxRows={12}
            value={text}
            onChange={(e) => setText(e.currentTarget.value)}
          />
          <div>
            <Button
              disabled={!text.trim()}
              loading={busy}
              onClick={() =>
                void add(
                  title.trim() || "Games",
                  new TextEncoder().encode(text).buffer as ArrayBuffer,
                )
              }
            >
              Add these games
            </Button>
          </div>
        </Stack>
      </Collapse>
      {message && (
        <Alert color="yellow" mb="md" withCloseButton onClose={() => setMessage(null)}>
          {message}
        </Alert>
      )}
      <div className={classes.books}>
        <BookCard
          id={CAPABLANCA.id}
          kind="♔"
          title={CAPABLANCA.title}
          text={where(CAPABLANCA.id, `${CAPABLANCA.author}. Tap a move to see it on the board.`)}
          onOpen={() => onOpen({ id: CAPABLANCA.id })}
        />
        {ownBooks().map((b) => (
          <BookCard
            key={`${b.id}-${b.title}`}
            id={b.id}
            kind={b.kind.toUpperCase()}
            title={b.title}
            text={where(b.id, "Not started")}
            own={b}
            onOpen={() => onOpen({ id: b.id })}
          />
        ))}
      </div>
    </div>
  );
}
