// Books you can play through: chapters of text whose moves and diagrams open on the board.
// Chess Fundamentals ships in this shape (data/capablanca.json), and PGN files are turned into it.
import { Chess } from "chessops/chess";
import { makeFen } from "chessops/fen";
import {
    type ChildNode,
    type Game,
    parsePgn,
    type PgnNodeData,
    startingPosition,
} from "chessops/pgn";
import { makeSan, parseSan } from "chessops/san";
import { parseUci } from "chessops";
import { makeUci } from "chessops/util";
import { positionFromFen } from "@/utils/chessops";

/** [parent move or -1, start position, uci, san, 1 when it belongs to the main line] */
export type MoveNode = [number, number, string, string, number];
/** Text, or a move as [number of the move, how the book prints it]. */
export type Piece = string | [number, string];
/** p text, c centred text, m a row of moves, d a diagram (move number, or -1-n for start n). */
export type Block = ["p" | "c" | "m", Piece[]] | ["d", number];

export type BookChapter = {
    title: string;
    part?: string;
    side: "white" | "black";
    roots: string[];
    nodes: MoveNode[];
    blocks: Block[];
};
export type StudyBook = {
    id: string;
    title: string;
    author?: string;
    year?: number;
    note?: string;
    chapters: BookChapter[];
};

/** What a study board shows: a start position, moves from it, and how many are played. */
export type Line = { start: string; moves: string[]; at: number };

export function pathTo(c: BookChapter, node: number): number[] {
    const path: number[] = [];
    for (let n = node; n >= 0; n = c.nodes[n][0]) path.unshift(n);
    return path;
}

/** The moves the book gives after a move, following its main line. */
function continuation(c: BookChapter, node: number, root: number): number[] {
    const out: number[] = [];
    for (let at = node; ;) {
        const next = c.nodes
            .map((n, i) => [n, i] as const)
            .filter(([n]) => n[0] === at && n[1] === root)
            .sort(([a], [b]) => b[4] - a[4])[0];
        if (!next) return out;
        at = next[1];
        out.push(at);
    }
}

/** The line for a move or, below zero, a start position; it can be played on as in the book. */
export function lineTo(c: BookChapter, ref: number): Line {
    const root = ref < 0 ? -1 - ref : c.nodes[ref][1];
    const node = ref < 0 ? -1 : ref;
    const path = pathTo(c, node);
    return {
        start: c.roots[root],
        moves: [...path, ...continuation(c, node, root)].map((n) => c.nodes[n][2]),
        at: path.length,
    };
}

/** Each start position of a chapter that has a main line to find, as move numbers. */
export function exercises(c: BookChapter): { root: number; moves: number[] }[] {
    return c.roots
        .map((_, root) => {
            const moves: number[] = [];
            for (let at = -1; ;) {
                at = c.nodes.findIndex((n) => n[0] === at && n[1] === root && n[4] === 1);
                if (at < 0) return { root, moves };
                moves.push(at);
            }
        })
        .filter((e) => e.moves.length > 0);
}

export type Replay = { fen: string; san: string[]; uci: string[] };

/** Plays the first `n` moves of a line. Stops at the first move that isn't legal. */
export function replay(line: Line, n = line.at): Replay {
    const [pos] = positionFromFen(line.start);
    const out: Replay = { fen: line.start, san: [], uci: [] };
    if (!pos) return out;
    for (const uci of line.moves.slice(0, n)) {
        const move = parseUci(uci);
        if (!move || !pos.isLegal(move)) break;
        out.san.push(makeSan(pos, move));
        out.uci.push(uci);
        pos.play(move);
    }
    out.fen = makeFen(pos.toSetup());
    return out;
}

/** Moves in SAN from a position, as far as they are legal. */
export function legalMoves(fen: string, sans: string[]): string[] {
    const [pos] = positionFromFen(fen);
    const out: string[] = [];
    if (!pos) return out;
    for (const san of sans) {
        const move = parseSan(pos, san.replace(/^\d+\.*/, "").replace(/[!?]+$/, ""));
        if (!move) break;
        out.push(makeUci(move));
        pos.play(move);
    }
    return out;
}

/** Comments carry clock times and arrows for other programs; readers don't want them. */
const clean = (c: string) =>
    c
        .replace(/\[%[^\]]*\]/g, "")
        .replace(/\s+/g, " ")
        .trim();
const GLYPHS: Record<number, string> = { 1: "!", 2: "?", 3: "!!", 4: "??", 5: "!?", 6: "?!" };

function chapterOf(game: Game<PgnNodeData>, no: number): BookChapter | null {
    const start = startingPosition(game.headers);
    if (start.isErr) return null;
    const h = (k: string) => {
        const v = game.headers.get(k);
        return v && !/^\?+$/.test(v) ? v : "";
    };
    const players = h("White") && h("Black") ? `${h("White")} – ${h("Black")}` : h("White");
    const title =
        h("ChapterName") ||
        [players, h("Result") !== "*" && h("Result")].filter(Boolean).join(", ");
    const c: BookChapter = {
        title: title || h("Event") || `Game ${no}`,
        side: h("Orientation") === "black" ? "black" : "white",
        roots: [makeFen(start.value.toSetup())],
        nodes: [],
        blocks: [],
    };
    const about = [h("Event"), h("Date").replace(/\.?\?+/g, ""), h("Opening") || h("ECO")]
        .filter((x) => x && x !== c.title)
        .join(" · ");
    if (about) c.blocks.push(["c", [about]]);
    let row: Piece[] = [];
    const flush = (kind: "p" | "m") => {
        if (row.length) c.blocks.push([kind, row]);
        row = [];
    };
    const say = (texts?: string[]) => {
        const text = (texts ?? []).map(clean).filter(Boolean).join(" ");
        if (!text) return false;
        flush("m");
        c.blocks.push(["p", [text]]);
        return true;
    };
    say(game.comments);

    /** One move; returns its number, or null when the file has an illegal move here. */
    const add = (
        n: ChildNode<PgnNodeData>,
        pos: Chess,
        parent: number,
        main: boolean,
        no: boolean,
    ) => {
        const move = parseSan(pos, n.data.san);
        if (!move) return null;
        const san = makeSan(pos, move);
        if (pos.turn === "white") row.push(`${row.length ? " " : ""}${pos.fullmoves}. `);
        else row.push(no ? `${row.length ? " " : ""}${pos.fullmoves}... ` : " ");
        c.nodes.push([parent, 0, makeUci(move), san, main ? 1 : 0]);
        const id = c.nodes.length - 1;
        row.push([id, san + (n.data.nags ?? []).map((g) => GLYPHS[g] ?? "").join("")]);
        pos.play(move);
        return id;
    };
    /** A side line stays in one paragraph, with its own side lines in brackets. */
    const side = (n: ChildNode<PgnNodeData>, pos: Chess, parent: number) => {
        let at: ChildNode<PgnNodeData> | undefined = n;
        let numbered = true;
        while (at) {
            const id = add(at, pos, parent, false, numbered);
            if (id === null) return;
            const words = (at.data.comments ?? []).map(clean).filter(Boolean).join(" ");
            if (words) row.push(` ${words}`);
            numbered = !!words;
            const next: ChildNode<PgnNodeData>[] = at.children;
            for (const alt of next.slice(1)) {
                row.push(" (");
                side(alt, pos.clone(), id);
                row.push(")");
                numbered = true;
            }
            parent = id;
            at = next[0];
        }
    };
    const pos = start.value.clone() as Chess;
    let parent = -1;
    let siblings = game.moves.children;
    let numbered = true;
    while (siblings.length) {
        const [n, ...alts] = siblings;
        const before = pos.clone();
        say(n.data.startingComments);
        const id = add(n, pos, parent, true, numbered);
        if (id === null) break;
        numbered = say(n.data.comments);
        for (const alt of alts) {
            flush("m");
            side(alt, before.clone(), parent);
            flush("p");
            numbered = true;
        }
        parent = id;
        siblings = n.children;
    }
    flush("m");
    return c;
}

/** Every game or chapter of a PGN file. Variants and broken games are left out. */
export function bookFromPgn(id: string, title: string, pgn: string): StudyBook {
    const chapters = parsePgn(pgn)
        .filter((g) => g.moves.children.length > 0 || g.comments?.length || g.headers.has("FEN"))
        .map((g, i) => chapterOf(g, i + 1))
        .filter((c): c is BookChapter => c !== null);
    return { id, title, chapters };
}
