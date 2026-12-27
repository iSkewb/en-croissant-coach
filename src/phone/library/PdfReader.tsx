// Your own PDF next to a live board. Claude can read the diagrams on a page and set them up.
import {
  ActionIcon,
  Alert,
  Button,
  Group,
  Loader,
  NativeSelect,
  NumberInput,
  SegmentedControl,
  Text,
} from "@mantine/core";
import { useElementSize, useMediaQuery } from "@mantine/hooks";
import {
  IconChevronLeft,
  IconChevronRight,
  IconMarquee2,
  IconScan,
  IconX,
  IconZoomIn,
  IconZoomOut,
} from "@tabler/icons-react";
import { INITIAL_FEN } from "chessops/fen";
import { type PointerEvent, useEffect, useRef, useState } from "react";
import { BackButton } from "@/components/coach/ui";
import type { Line } from "./book";
import { findPositions, type FoundPosition } from "./claude";
import {
  type OwnBook,
  pagePositions,
  reading,
  savePagePositions,
  saveReading,
  useStore,
} from "./data";
import { loadFile } from "./files";
import classes from "./Library.module.css";
import { MiniBoard } from "./MiniBoard";
import { type Box, contents, drawPage, type Heading, openPdf, pagePicture, type Pdf } from "./pdf";
import StudyBoard from "./StudyBoard";

const ZOOMS = [1, 1.3, 1.7, 2.2, 3];
type Show = "both" | "page" | "board";

function Page({
  pdf,
  no,
  zoom,
  marking,
  onMark,
}: {
  pdf: Pdf;
  no: number;
  zoom: number;
  marking: boolean;
  onMark: (b: Box) => void;
}) {
  const { ref, width } = useElementSize();
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [from, setFrom] = useState<{ x: number; y: number } | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [failed, setFailed] = useState(false);
  const wide = Math.round(width * zoom);

  useEffect(() => {
    if (!wide || !canvas.current) return;
    const c = canvas.current;
    setFailed(false);
    const job = drawPage(pdf, no, c, wide);
    job.done.then(
      () => setSize({ w: c.offsetWidth, h: c.offsetHeight }),
      () => setFailed(true),
    );
    return job.stop;
  }, [pdf, no, wide]);
  useEffect(() => {
    frame.current?.scrollTo({ top: 0 });
  }, [no]);

  const at = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const clamp = (v: number) => Math.max(0, Math.min(1, v));
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) };
  };
  return (
    <div className={classes.pageBox} ref={frame}>
      <div ref={ref} />
      <canvas ref={canvas} role="img" aria-label={`Page ${no}`} />
      {failed && (
        <Text p="md" c="dark">
          This page could not be drawn.
        </Text>
      )}
      {marking && (
        <div
          className={classes.grab}
          style={{ width: size.w, height: size.h }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setFrom(at(e));
            setBox(null);
          }}
          onPointerMove={(e) => {
            if (!from) return;
            const p = at(e);
            setBox({
              x: Math.min(p.x, from.x),
              y: Math.min(p.y, from.y),
              w: Math.abs(p.x - from.x),
              h: Math.abs(p.y - from.y),
            });
          }}
          onPointerUp={() => {
            setFrom(null);
            // A tap is not a box.
            if (box && box.w > 0.04 && box.h > 0.03) onMark(box);
            setBox(null);
          }}
          onPointerCancel={() => {
            setFrom(null);
            setBox(null);
          }}
        >
          {box && (
            <div
              className={classes.grabbed}
              style={{
                left: `${box.x * 100}%`,
                top: `${box.y * 100}%`,
                width: `${box.w * 100}%`,
                height: `${box.h * 100}%`,
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

export default function PdfReader({
  own,
  at,
  onBack,
}: {
  own: OwnBook;
  at?: number;
  onBack: () => void;
}) {
  useStore();
  const narrow = useMediaQuery("(max-width: 900px)", false, { getInitialValueInEffect: false });
  const [pdf, setPdf] = useState<Pdf | null>(null);
  const [toc, setToc] = useState<Heading[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(at ?? reading(own.id)?.at ?? 1);
  const [zoom, setZoom] = useState(0);
  const [show, setShow] = useState<Show>("both");
  const [marking, setMarking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [line, setLine] = useState<Line>({ start: INITIAL_FEN, moves: [], at: 0 });
  const [side, setSide] = useState<"white" | "black">("white");
  const found = pagePositions(own.id, page);
  const view: Show = narrow && show === "both" ? "page" : show;

  useEffect(() => {
    let live = true;
    let opened: Pdf | null = null;
    loadFile(own.id, own.asset)
      .then(openPdf)
      .then((d) => {
        if (!live) return void d.loadingTask.destroy();
        opened = d;
        setPdf(d);
        contents(d).then(
          (t) => live && setToc(t),
          () => {},
        );
      })
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
      void opened?.loadingTask.destroy();
    };
  }, [own.id, own.asset]);

  const pages = pdf?.numPages ?? 0;
  const go = (n: number) => {
    const next = Math.max(1, Math.min(pages, Math.round(n)));
    setPage(next);
    setPicked(null);
    setNote(null);
    setMarking(false);
  };
  // Leafing through quickly should not save every page.
  useEffect(() => {
    if (!pages) return;
    const t = setTimeout(() => {
      void saveReading({
        id: own.id,
        at: page,
        label: `Page ${page}`,
        title: own.title,
        of: pages,
        done: [],
      });
    }, 800);
    return () => clearTimeout(t);
  }, [page, pages, own.id, own.title]);

  const pick = (f: FoundPosition, i: number) => {
    setPicked(i);
    setLine({ start: f.fen, moves: f.moves, at: 0 });
    setSide(f.side);
    if (narrow) setShow("board");
  };

  async function read(box?: Box) {
    if (!pdf) return;
    const no = page;
    setMarking(false);
    setBusy(true);
    setNote(null);
    try {
      const items = await findPositions(await pagePicture(pdf, no, box));
      if (!items.length) {
        setNote(
          box
            ? "No full board in that part. Draw the box around the whole diagram."
            : "No diagrams on this page. If there is one, mark it with a box.",
        );
        return;
      }
      const old = box ? pagePositions(own.id, no) : [];
      const all = [...old, ...items.filter((x) => !old.some((o) => o.fen === x.fen))];
      await savePagePositions(own.id, no, all);
      setNote("Compare the board with the page. The pencil under the board corrects a piece.");
      if (box) {
        const i = all.findIndex((x) => x.fen === items[0].fen);
        pick(all[i], i);
      }
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (error)
    return (
      <div>
        <BackButton label="Learn" onClick={onBack} />
        <Alert color="yellow">{error}</Alert>
      </div>
    );
  if (!pdf) return <Loader />;
  const heading = [...toc].reverse().find((h) => h.page <= page);
  return (
    <div>
      <Group justify="space-between" mb="xs" gap="xs">
        <BackButton label={own.title} onClick={onBack} />
        <Group gap="xs">
          {toc.length > 0 && (
            <NativeSelect
              aria-label="Contents"
              maw={220}
              value={heading ? toc.indexOf(heading) : ""}
              onChange={(e) => go(toc[Number(e.currentTarget.value)].page)}
            >
              {!heading && <option value="">Contents</option>}
              {toc.map((h, i) => (
                <option key={i} value={i}>
                  {"\u2003".repeat(h.depth)}
                  {h.title}
                </option>
              ))}
            </NativeSelect>
          )}
          <SegmentedControl
            value={view}
            onChange={(v) => setShow(v as Show)}
            data={[
              ...(narrow ? [] : [{ value: "both", label: "Both" }]),
              { value: "page", label: "Page" },
              { value: "board", label: "Board" },
            ]}
          />
        </Group>
      </Group>
      <div
        className={classes.reader}
        style={view === "both" ? undefined : { gridTemplateColumns: "minmax(0, 1fr)" }}
      >
        {view !== "board" && (
          <div>
            <Group justify="space-between" mb="xs" gap="xs">
              <Group gap={4} wrap="nowrap">
                <ActionIcon
                  size={44}
                  variant="default"
                  aria-label="Previous page"
                  disabled={page <= 1}
                  onClick={() => go(page - 1)}
                >
                  <IconChevronLeft />
                </ActionIcon>
                <NumberInput
                  aria-label="Page"
                  w={64}
                  size="md"
                  hideControls
                  min={1}
                  max={pages}
                  key={page}
                  defaultValue={page}
                  onBlur={(e) => {
                    const n = Number(e.currentTarget.value);
                    if (n && n !== page) go(n);
                  }}
                  onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                />
                <Text size="sm" c="dimmed" style={{ whiteSpace: "nowrap" }}>
                  of {pages}
                </Text>
                <ActionIcon
                  size={44}
                  variant="default"
                  aria-label="Next page"
                  disabled={page >= pages}
                  onClick={() => go(page + 1)}
                >
                  <IconChevronRight />
                </ActionIcon>
              </Group>
              <Group gap={0} wrap="nowrap">
                <ActionIcon
                  size={44}
                  variant="subtle"
                  color="gray"
                  aria-label="Smaller"
                  disabled={zoom === 0}
                  onClick={() => setZoom(zoom - 1)}
                >
                  <IconZoomOut size={20} />
                </ActionIcon>
                <ActionIcon
                  size={44}
                  variant="subtle"
                  color="gray"
                  aria-label="Larger"
                  disabled={zoom === ZOOMS.length - 1}
                  onClick={() => setZoom(zoom + 1)}
                >
                  <IconZoomIn size={20} />
                </ActionIcon>
              </Group>
            </Group>
            <Page
              pdf={pdf}
              no={page}
              zoom={ZOOMS[zoom]}
              marking={marking}
              onMark={(b) => void read(b)}
            />
          </div>
        )}
        <div className={view === "page" ? undefined : classes.board}>
          <Group gap="xs">
            {busy ? (
              <Group gap="xs" h={36}>
                <Loader size="xs" />
                <Text size="sm">Claude is reading the page. This can take half a minute.</Text>
              </Group>
            ) : (
              view !== "board" && (
                <>
                  <Button
                    variant="default"
                    leftSection={<IconScan size={18} />}
                    onClick={() => void read()}
                  >
                    Set up this page's diagrams
                  </Button>
                  <Button
                    variant={marking ? "filled" : "subtle"}
                    leftSection={marking ? <IconX size={18} /> : <IconMarquee2 size={18} />}
                    onClick={() => setMarking(!marking)}
                  >
                    {marking ? "Cancel" : "Just one"}
                  </Button>
                </>
              )
            )}
          </Group>
          {(marking || note) && (
            <Text size="sm" mt={6} aria-live="polite">
              {marking ? "Drag a box around the diagram on the page." : note}
            </Text>
          )}
          {found.length > 0 && (
            <Group gap="xs" my={6}>
              {found.map((f, i) => (
                <button
                  key={i}
                  type="button"
                  className={classes.found}
                  data-active={picked === i || undefined}
                  onClick={() => pick(f, i)}
                >
                  <MiniBoard fen={f.fen} side={f.side} />
                  {f.label}
                </button>
              ))}
            </Group>
          )}
          {view !== "page" && (
            <StudyBoard
              line={line}
              onLine={setLine}
              side={side}
              onSide={setSide}
              topic="General"
              title={picked !== null && found[picked] ? found[picked].label : `Page ${page}`}
              source={{ book: own.id, at: page, label: `${own.title}, page ${page}` }}
              onFix={(fen) => {
                setLine({ start: fen, moves: [], at: 0 });
                if (picked !== null && found[picked])
                  void savePagePositions(
                    own.id,
                    page,
                    found.map((f, i) => (i === picked ? { ...f, fen, moves: [] } : f)),
                  );
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
