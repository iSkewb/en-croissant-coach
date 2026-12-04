// Chooses opening lines from Lichess game statistics (unit-tested in studyPgn.test.ts).
//
// From the opening's defining moves, the tree grows best-first by how often a line happens:
// - on your move, the move that scores best for you among the moves players at your level
//   really play (Stockfish checks it later);
// - on the opponent's move, their most common replies (each at least MIN_SHARE of games).
// A popular move of yours that scores clearly worse is kept as a "wrong" branch to explain.
import type { ExplorerPosition } from "@/utils/lichess/studies";
import type { Side } from "./studyPgn";

export type Explore = (playUci: string[]) => Promise<ExplorerPosition | null>;

export type MoveStat = { san: string; uci: string; games: number; share: number; score: number };

export type OpeningLine = {
    sans: string[];
    ucis: string[];
    /** How often this line happens at your level, 0-1 (product of opponent move shares). */
    weight: number;
    /** Stats of each move on the line, by index (null for the opening's defining moves). */
    stats: (MoveStat | null)[];
    /** Popular moves of yours that score worse, by index of your move. */
    alternatives: { index: number; move: MoveStat }[];
};

export const MIN_SHARE = 0.12;
export const MAX_REPLIES = 3;
export const MIN_GAMES = 40;
/** A popular move of yours scoring this much worse (0-1) becomes a "wrong" branch. */
export const WORSE_BY = 0.06;

function total(p: { white: number; draws: number; black: number }) {
    return p.white + p.draws + p.black;
}

/** Score (0-1) for `side` after a move, from the explorer's results. */
function scoreFor(m: { white: number; draws: number; black: number }, side: Side) {
    const t = total(m);
    if (!t) return 0.5;
    const wins = side === "white" ? m.white : m.black;
    return (wins + m.draws / 2) / t;
}

function stats(pos: ExplorerPosition, side: Side): MoveStat[] {
    const all = total(pos) || pos.moves.reduce((s, m) => s + total(m), 0);
    return pos.moves.map((m) => ({
        san: m.san,
        uci: m.uci,
        games: total(m),
        share: all ? total(m) / all : 0,
        score: scoreFor(m, side),
    }));
}

/**
 * Grow lines from `start` (UCI and SAN moves from the start position) until `maxLines` complete
 * lines exist or `maxRequests` explorer calls were made. Lines end on one of your moves.
 */
export async function buildOpeningLines(
    explore: Explore,
    side: Side,
    start: { ucis: string[]; sans: string[] },
    opts: { maxLines?: number; extraPlies?: number; maxRequests?: number } = {},
): Promise<OpeningLine[]> {
    const maxLines = opts.maxLines ?? 8;
    const extraPlies = opts.extraPlies ?? 10;
    const maxRequests = opts.maxRequests ?? 60;
    const maxPlies = start.ucis.length + extraPlies;
    const mine = (ply: number) => (ply % 2 === 0 ? "white" : "black") === side;

    type Node = Omit<OpeningLine, "weight"> & { weight: number };
    const queue: Node[] = [
        {
            sans: [...start.sans],
            ucis: [...start.ucis],
            weight: 1,
            stats: start.ucis.map(() => null),
            alternatives: [],
        },
    ];
    const done: OpeningLine[] = [];
    let requests = 0;

    const finish = (n: Node) => {
        // End on your move.
        let k = n.ucis.length;
        while (k > start.ucis.length && !mine(k - 1)) k--;
        if (k <= start.ucis.length) return;
        done.push({
            sans: n.sans.slice(0, k),
            ucis: n.ucis.slice(0, k),
            weight: n.weight,
            stats: n.stats.slice(0, k),
            alternatives: n.alternatives.filter((a) => a.index < k),
        });
    };

    while (queue.length && done.length < maxLines) {
        queue.sort((a, b) => b.weight - a.weight);
        const n = queue.shift()!;
        const ply = n.ucis.length;
        if (ply >= maxPlies || requests >= maxRequests) {
            finish(n);
            continue;
        }
        requests++;
        const pos = await explore(n.ucis).catch(() => null);
        if (!pos || total(pos) < MIN_GAMES || pos.moves.length === 0) {
            finish(n);
            continue;
        }
        const st = stats(pos, side).filter((m) => m.games > 0);
        if (mine(ply)) {
            const played = st.filter((m) => m.share >= 0.05 && m.games >= 10);
            const pool = played.length ? played : st.slice(0, 1);
            const best = [...pool].sort((a, b) => b.score - a.score || b.games - a.games)[0];
            const alternatives = [...n.alternatives];
            const worse = st
                .filter(
                    (m) => m.uci !== best.uci && m.share >= 0.1 && best.score - m.score >= WORSE_BY,
                )
                .sort((a, b) => b.share - a.share)[0];
            if (worse) alternatives.push({ index: ply, move: worse });
            queue.push({
                sans: [...n.sans, best.san],
                ucis: [...n.ucis, best.uci],
                weight: n.weight,
                stats: [...n.stats, best],
                alternatives,
            });
        } else {
            const replies = st.filter((m) => m.share >= MIN_SHARE).slice(0, MAX_REPLIES);
            if (replies.length === 0) {
                finish(n);
                continue;
            }
            for (const r of replies)
                queue.push({
                    sans: [...n.sans, r.san],
                    ucis: [...n.ucis, r.uci],
                    weight: n.weight * r.share,
                    stats: [...n.stats, r],
                    alternatives: n.alternatives,
                });
        }
    }
    // Most common first; drop lines that are a prefix of another.
    const sorted = done.sort((a, b) => b.weight - a.weight);
    return sorted.filter(
        (l, i) =>
            !sorted.some(
                (o, j) =>
                    j !== i &&
                    o.ucis.length > l.ucis.length &&
                    l.ucis.every((u, k) => o.ucis[k] === u),
            ),
    );
}
