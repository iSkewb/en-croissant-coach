// The library as real books: a rendered shelf whose spines you can press, and the covers.
import { UnstyledButton } from "@mantine/core";
import { type ReactNode, useState } from "react";
import shelf from "@/assets/club/shelf.webp";
import classes from "./BookArt.module.css";

const covers = import.meta.glob<string>("@/assets/club/cover-*.webp", {
  eager: true,
  import: "default",
});

/** Where each spine is in the picture: left, top, right, bottom as fractions. */
const SPINES: Record<string, [number, number, number, number]> = {
  foundations: [0.0559, 0.0985, 0.1243, 0.9789],
  tactics: [0.1275, 0.0419, 0.2008, 0.9789],
  checkmates: [0.2037, 0.1268, 0.2682, 0.9789],
  calculation: [0.2707, 0.0631, 0.3385, 0.9789],
  pawns: [0.3408, 0.1127, 0.4136, 0.9789],
  pieces: [0.4154, 0.0773, 0.4824, 0.9789],
  planning: [0.484, 0.0277, 0.5651, 0.9789],
  attack: [0.5663, 0.1056, 0.6339, 0.9789],
  defence: [0.6348, 0.0561, 0.7058, 0.9789],
  endgames: [0.7064, 0.0844, 0.7869, 0.9789],
  games: [0.7872, 0.1197, 0.8618, 0.9789],
  openings: [0.8618, 0.0348, 0.9462, 0.9789],
};
const pct = (v: number) => `${(v * 100).toFixed(3)}%`;

export function Cover({ track, width }: { track: string; width: number }) {
  const src = Object.entries(covers).find(([k]) => k.endsWith(`cover-${track}.webp`))?.[1];
  return src ? <img src={src} width={width} alt="" className={classes.cover} /> : null;
}

export type ShelfBook = { id: string; title: string; blurb: string; note: string };

export function BookShelf({
  books,
  onOpen,
  children,
}: {
  books: ShelfBook[];
  onOpen: (id: string) => void;
  /** Shown under the shelf while no book is pointed at. */
  children?: ReactNode;
}) {
  const [over, setOver] = useState<ShelfBook | null>(null);
  return (
    <div>
      <div className={classes.scroller}>
        <div className={classes.shelf}>
          <img src={shelf} alt="" className={classes.picture} />
          {books.map((b) => {
            const [x0, y0, x1, y1] = SPINES[b.id];
            const w = x1 - x0;
            const h = y1 - y0;
            return (
              <UnstyledButton
                key={b.id}
                className={classes.book}
                aria-label={`${b.title}, ${b.note}`}
                data-testid={`book-${b.id}`}
                style={{ left: pct(x0), top: pct(y0), width: pct(w), height: pct(h) }}
                onClick={() => onOpen(b.id)}
                onMouseEnter={() => setOver(b)}
                onMouseLeave={() => setOver(null)}
                onFocus={() => setOver(b)}
                onBlur={() => setOver(null)}
              >
                {/* The same piece of the picture again, so that this book can come forward. */}
                <span
                  style={{
                    backgroundImage: `url(${shelf})`,
                    backgroundSize: `${pct(1 / w)} ${pct(1 / h)}`,
                    backgroundPosition: `${pct(x0 / (1 - w))} ${pct(y0 / (1 - h))}`,
                  }}
                />
              </UnstyledButton>
            );
          })}
        </div>
        <div className={classes.edge} aria-hidden="true">
          {books.map((b) => {
            const [x0, , x1] = SPINES[b.id];
            return (
              <span
                key={b.id}
                style={{ left: pct(x0 - 0.01), width: pct(x1 - x0 + 0.02) }}
                data-over={over?.id === b.id || undefined}
              >
                {b.note}
              </span>
            );
          })}
        </div>
      </div>
      <div className={classes.caption}>
        {over ? (
          <>
            <strong>{over.title}.</strong> {over.blurb}
          </>
        ) : (
          children
        )}
      </div>
    </div>
  );
}
