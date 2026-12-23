// The library: eleven books plus the opening guides. Headers are read up front (cheap);
// the positions and moves of a chapter are only parsed when it is opened.
import attack from "./content/attack.txt?raw";
import calculation from "./content/calculation.txt?raw";
import checkmates from "./content/checkmates.txt?raw";
import defence from "./content/defence.txt?raw";
import endgames from "./content/endgames.txt?raw";
import foundations from "./content/foundations.txt?raw";
import games from "./content/games.txt?raw";
import openingsD4 from "./content/openings-d4.txt?raw";
import openingsE4 from "./content/openings-e4.txt?raw";
import pawns from "./content/pawns.txt?raw";
import pieces from "./content/pieces.txt?raw";
import planning from "./content/planning.txt?raw";
import tactics from "./content/tactics.txt?raw";
import { type Lesson, parseLessons } from "./format";
import { guideLesson, type OpeningGuide, parseGuides } from "./openings";

export type Book = { id: string; title: string; blurb: string; color: string; source: string };

export const BOOKS: Book[] = [
    {
        id: "foundations",
        title: "Foundations",
        blurb: "Board vision, safety, opening principles and how to think before a move.",
        color: "blue",
        source: foundations,
    },
    {
        id: "tactics",
        title: "Tactics",
        blurb: "Every motif: how it works, how to spot it, how to stop it.",
        color: "red",
        source: tactics,
    },
    {
        id: "checkmates",
        title: "Checkmates",
        blurb: "The mating patterns, from the back rank to the classic sacrifices.",
        color: "pink",
        source: checkmates,
    },
    {
        id: "calculation",
        title: "Calculation",
        blurb: "Candidate moves, forcing lines, visualisation and when to stop.",
        color: "violet",
        source: calculation,
    },
    {
        id: "pawns",
        title: "Pawn play",
        blurb: "Pawn structures, weaknesses, levers, majorities and passed pawns.",
        color: "orange",
        source: pawns,
    },
    {
        id: "pieces",
        title: "Piece play",
        blurb: "Knights, bishops, rooks, queen and king: where they belong and why.",
        color: "teal",
        source: pieces,
    },
    {
        id: "planning",
        title: "Middlegame plans",
        blurb: "Reading a position, typical structures and turning an edge into a plan.",
        color: "cyan",
        source: planning,
    },
    {
        id: "attack",
        title: "Attack",
        blurb: "Opening lines, sacrifices and bringing the last piece.",
        color: "grape",
        source: attack,
    },
    {
        id: "defence",
        title: "Defence",
        blurb: "Holding bad positions, counterattack and fighting back.",
        color: "indigo",
        source: defence,
    },
    {
        id: "endgames",
        title: "Endgames",
        blurb: "Pawn, rook and piece endings that decide real games.",
        color: "green",
        source: endgames,
    },
    {
        id: "games",
        title: "Model games",
        blurb: "Classic games, move by move, with the ideas behind them.",
        color: "yellow",
        source: games,
    },
];

export const OPENINGS_BOOK = {
    id: "openings",
    title: "Openings",
    blurb: "Guides to every sound opening, plus 3,641 named lines with an honest verdict.",
    color: "lime",
};

export type LessonInfo = Omit<Lesson, "steps" | "rules">;

/** Only the header lines of a book: enough for lists and recommendations. */
export function readHeaders(track: string, source: string): LessonInfo[] {
    const out: LessonInfo[] = [];
    for (const raw of source.split(/\r?\n/)) {
        const text = raw.trim();
        if (text.startsWith("==")) {
            const [id, title, level, minutes] = text
                .slice(2)
                .split("|")
                .map((s) => s.trim());
            out.push({
                id,
                title,
                track,
                level: Number(level),
                minutes: Number(minutes ?? 8),
                why: "",
                themes: [],
                tags: [],
                books: [],
            });
            continue;
        }
        const m = text.match(/^(why|themes|tags|books):\s*(.*)$/);
        const cur = out[out.length - 1];
        if (!m || !cur) continue;
        const values = (sep: string) =>
            m[2]
                .split(sep)
                .map((s) => s.trim())
                .filter(Boolean);
        if (m[1] === "why") cur.why = m[2];
        else if (m[1] === "books") cur.books = values(";");
        else cur[m[1] as "themes" | "tags"] = values(",");
    }
    return out;
}

/** The text of one chapter, header included. */
export function chapterSource(source: string, id: string): string | null {
    const lines = source.split(/\r?\n/);
    const start = lines.findIndex(
        (l) => l.startsWith("==") && l.slice(2).split("|")[0].trim() === id,
    );
    if (start < 0) return null;
    const next = lines.findIndex((l, i) => i > start && l.startsWith("=="));
    return lines.slice(start, next < 0 ? undefined : next).join("\n");
}

let infoCache: LessonInfo[] | null = null;
/** Chapters of all books except the openings, in reading order. */
export function allChapters(): LessonInfo[] {
    infoCache ??= BOOKS.flatMap((b) => readHeaders(b.id, b.source));
    return infoCache;
}

let guideCache: OpeningGuide[] | null = null;
export function openingGuides(): OpeningGuide[] {
    guideCache ??= [...parseGuides(openingsE4), ...parseGuides(openingsD4)];
    return guideCache;
}

const lessonCache = new Map<string, Lesson>();
export function loadLesson(id: string): Lesson | null {
    const hit = lessonCache.get(id);
    if (hit) return hit;
    let lesson: Lesson | null = null;
    if (id.startsWith("op-")) {
        const g = openingGuides().find((x) => x.id === id.slice(3));
        lesson = g ? guideLesson(g) : null;
    } else {
        for (const b of BOOKS) {
            const text = chapterSource(b.source, id);
            if (text) {
                lesson = parseLessons(b.id, text)[0] ?? null;
                break;
            }
        }
    }
    if (lesson) lessonCache.set(id, lesson);
    return lesson;
}

export const bookOf = (track: string) =>
    track === "openings" ? OPENINGS_BOOK : (BOOKS.find((b) => b.id === track) ?? BOOKS[0]);

export const LEVEL_LABELS = [
    "",
    "Beginner",
    "Improver",
    "Club player",
    "Strong club",
    "Expert",
    "Master",
];
/** Rough rating range each level is written for (Chess.com rapid). */
export const LEVEL_RATINGS = [
    "",
    "under 800",
    "800–1200",
    "1200–1600",
    "1600–1900",
    "1900–2200",
    "2200+",
];

export function levelForRating(rating: number): number {
    return rating < 800
        ? 1
        : rating < 1200
          ? 2
          : rating < 1600
            ? 3
            : rating < 1900
              ? 4
              : rating < 2200
                ? 5
                : 6;
}
