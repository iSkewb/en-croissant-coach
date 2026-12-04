// Pure builders for Coach's Lichess study chapters (unit-tested in src/utils/tests/studyPgn.test.ts).
// A chapter is an Interactive lesson ("gamebook"): you play your side, Lichess plays the other.
// Comments on your moves explain them; a side line on one of your moves is a "wrong" move whose
// comment says why it fails.
import { makeUci, parseUci } from "chessops";
import { INITIAL_FEN, makeFen } from "chessops/fen";
import { makeSan, parseSan } from "chessops/san";
import { positionFromFen } from "@/utils/chessops";
import type { Mistake } from "@/utils/training";

export type Side = "white" | "black";

export type WrongMove = {
    /** Index in `moves` of the player move this replaces. */
    index: number;
    san: string;
    comment: string;
    /** Moves after the wrong one (the refutation), SAN. */
    line?: string[];
};

export type ChapterSpec = {
    /** Unique per study: "mistake:12", "lesson:3", "game:<id>:<ply>". */
    source: string;
    name: string;
    side: Side;
    /** Start position; null = the standard start. */
    fen: string | null;
    /** Main line in SAN from `fen`. */
    moves: string[];
    intro?: string;
    /** Comment after the move at that index. */
    comments: Record<number, string>;
    wrong: WrongMove[];
    outro?: string;
    /** A nudge for the first move to find. Lichess's own hint box can't be set through its API,
     *  so it goes at the end of the intro. */
    hint?: string;
    /** Pages the explanations are based on, listed at the end of the chapter. */
    sources?: { title: string; url: string }[];
    /** Extra header, e.g. the game it came from. */
    annotator?: string;
};

export type BuiltChapter = { pgn: string; moves: string[] } | { error: string };

const clean = (t: string) => t.replace(/[{}]/g, "").replace(/\s+/g, " ").trim();

function sideToMove(fen: string): Side {
    return fen.split(" ")[1] === "b" ? "black" : "white";
}

function fullmove(fen: string): number {
    const n = Number(fen.split(" ")[5]);
    return Number.isFinite(n) && n > 0 ? n : 1;
}

/** Play SAN moves from a FEN; returns canonical SAN and the FEN before each move, or null. */
export function playSanLine(
    fen: string,
    sans: string[],
): { sans: string[]; fens: string[]; ucis: string[]; end: string } | null {
    const [pos] = positionFromFen(fen);
    if (!pos) return null;
    const out: string[] = [];
    const fens: string[] = [];
    const ucis: string[] = [];
    for (const raw of sans) {
        const san = raw.replace(/[!?]+$/, "").trim();
        const move = parseSan(pos, san);
        if (!move) return null;
        fens.push(makeFen(pos.toSetup()));
        out.push(makeSan(pos, move));
        ucis.push(makeUci(move));
        pos.play(move);
    }
    return { sans: out, fens, ucis, end: makeFen(pos.toSetup()) };
}

/** UCI moves from a FEN to SAN. Stops at the first illegal move. */
export function uciToSan(fen: string, ucis: string[]): string[] {
    const [pos] = positionFromFen(fen);
    if (!pos) return [];
    const out: string[] = [];
    for (const u of ucis) {
        const m = parseUci(u);
        if (!m || !pos.isLegal(m)) break;
        out.push(makeSan(pos, m));
        pos.play(m);
    }
    return out;
}

function numbered(sans: string[], startFen: string, firstIsContinuation = true): string {
    let turn = sideToMove(startFen);
    let n = fullmove(startFen);
    const parts: string[] = [];
    sans.forEach((san, i) => {
        if (turn === "white") parts.push(`${n}. ${san}`);
        else parts.push(i === 0 && firstIsContinuation ? `${n}... ${san}` : san);
        if (turn === "black") n++;
        turn = turn === "white" ? "black" : "white";
    });
    return parts.join(" ");
}

/** Build the PGN for one chapter. Validates every move; returns an error instead of bad PGN. */
export function buildChapterPgn(spec: ChapterSpec): BuiltChapter {
    const start = spec.fen ?? INITIAL_FEN;
    const main = playSanLine(start, spec.moves);
    if (!main) return { error: `illegal move in "${spec.name}"` };
    if (main.sans.length === 0) return { error: `"${spec.name}" has no moves` };

    const headers: [string, string][] = [
        ["Event", spec.name],
        ["Site", "En Croissant Coach"],
        ["Result", "*"],
    ];
    if (spec.annotator) headers.push(["Annotator", spec.annotator]);
    if (spec.fen) headers.push(["FEN", spec.fen], ["SetUp", "1"]);

    const tokens: string[] = [];
    const intro = [spec.intro, spec.hint ? `Stuck? Hint: ${spec.hint}` : undefined]
        .filter((t): t is string => !!t && !!clean(t))
        .map(clean)
        .join(" ");
    if (intro) tokens.push(`{ ${intro} }`);
    const sources = (spec.sources ?? []).filter((x) => /^https?:\/\//.test(x.url)).slice(0, 5);
    const outro = [
        spec.outro,
        sources.length
            ? `Sources: ${sources.map((x) => `${clean(x.title || x.url)} ${x.url}`).join(" ; ")}`
            : undefined,
    ]
        .filter((t): t is string => !!t && !!clean(t))
        .join(" ");

    let turn = sideToMove(start);
    let n = fullmove(start);
    let needNumber = true;
    main.sans.forEach((san, i) => {
        if (turn === "white") tokens.push(`${n}. ${san}`);
        else tokens.push(needNumber ? `${n}... ${san}` : san);
        needNumber = false;

        const isLast = i === main.sans.length - 1;
        const comment = [spec.comments[i], isLast ? outro : undefined]
            .filter((c): c is string => !!c && !!clean(c))
            .map(clean)
            .join(" ");
        if (comment) {
            tokens.push(`{ ${comment} }`);
            needNumber = true;
        }

        for (const w of spec.wrong.filter((x) => x.index === i)) {
            const alt = playSanLine(main.fens[i], [w.san, ...(w.line ?? [])]);
            if (!alt || alt.sans[0] === san) continue;
            const [first, ...rest] = alt.sans;
            const head = turn === "white" ? `${n}. ${first}` : `${n}... ${first}`;
            const restFen = playSanLine(main.fens[i], [first])!.end;
            const tail = rest.length ? ` ${numbered(rest, restFen, false)}` : "";
            tokens.push(`( ${head} { ${clean(w.comment)} }${tail} )`);
            needNumber = true;
        }

        if (turn === "black") n++;
        turn = turn === "white" ? "black" : "white";
    });
    tokens.push("*");

    const head = headers.map(([k, v]) => `[${k} "${v.replace(/"/g, "'")}"]`).join("\n");
    // One long line: Lichess keeps line breaks inside comments, so wrapping would split sentences.
    return { pgn: `${head}\n\n${tokens.join(" ")}\n`, moves: main.sans };
}

/** How many of your moves a mistake chapter asks for (like the drill). */
const MAX_PLAYER_MOVES = 3;

/**
 * Chapter skeleton for one of your mistakes: start at the position before it, the engine's best
 * line as the lesson (your moves only up to 3), and your game move as the wrong branch with the
 * engine's refutation. Text comes from Claude, or `fallback` explanations.
 */
export function mistakeChapter(m: Mistake, fallback?: { explanation?: string }): ChapterSpec {
    const side: Side = m.playerColor === "black" ? "black" : "white";
    const bestSans = m.bestLine ? m.bestLine.split(/\s+/).filter(Boolean) : [m.bestSan];
    const best = playableLine(m.fenBefore, bestSans);
    const refutation = legalPrefix(m.fenBefore, [
        m.playedSan,
        ...(m.refutationLine ? m.refutationLine.split(/\s+/).filter(Boolean) : []),
    ]).slice(0, 6);
    const vs = m.opponent ? `vs ${m.opponent}` : "from your game";
    return {
        source: `mistake:${m.id}`,
        name: m.bestSan ? `Find ${m.bestSan}` : "Find the move",
        side,
        fen: m.fenBefore,
        moves: best,
        intro: `Position ${vs}${m.date ? ` (${m.date})` : ""}. You played ${m.playedSan} here. Find the better move.`,
        comments: {},
        wrong:
            refutation.length && refutation[0] !== best[0]
                ? [
                      {
                          index: 0,
                          san: refutation[0],
                          line: refutation.slice(1),
                          comment: `This is what you played. ${refutation.length > 1 ? `After ${refutation.slice(1, 3).join(" ")} it goes wrong.` : ""}`,
                      },
                  ]
                : [],
        outro: fallback?.explanation,
        annotator: m.opening ?? undefined,
    };
}

/** Longest legal prefix of a SAN line. */
function legalPrefix(fen: string, sans: string[]): string[] {
    for (let n = sans.length; n > 0; n--) {
        const r = playSanLine(fen, sans.slice(0, n));
        if (r) return r.sans;
    }
    return [];
}

/** Engine line trimmed to at most 3 of your moves, ending on your move. */
function playableLine(fen: string, line: string[]): string[] {
    const sans = legalPrefix(fen, line);
    const maxPlies = MAX_PLAYER_MOVES * 2 - 1;
    const cut = sans.slice(0, maxPlies);
    return cut.length % 2 === 0 ? cut.slice(0, -1) : cut;
}

/** Make SAN lines from the start comparable to stored UCI game moves. */
export function sanLineToUci(sans: string[], fen: string = INITIAL_FEN): string[] | null {
    return playSanLine(fen, sans)?.ucis ?? null;
}

/** Does a game (UCI moves from the start) begin with any of these UCI prefixes? */
export function gameMatches(movesUci: string, signatures: string[]): boolean {
    const game = movesUci.trim().split(/\s+/);
    return signatures.some((sig) => {
        const s = sig.trim().split(/\s+/).filter(Boolean);
        return s.length > 0 && s.every((u, i) => game[i] === u);
    });
}
