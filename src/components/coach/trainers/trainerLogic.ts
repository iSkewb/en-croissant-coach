// Pure rules of the practice games (unit-tested). Each game trains one thing that shows up in
// real play; none of them hands out points for just turning up.
import { PHONE } from "@/utils/platform";
import { attacks, makeSquare, parseSquare } from "chessops";
import type { Mistake } from "@/utils/training";
import { positionOf, type TryStep } from "../learn/format";

export type GameId = "loose" | "safe" | "sprint" | "ahead" | "knight";

export type GameInfo = { id: GameId; title: string; skill: string; how: string; unit: string };
const GAMES: GameInfo[] = [
    {
        id: "loose",
        title: "Loose pieces",
        skill: "Board vision",
        how: "Click every piece that nothing protects. Most tactics start with one.",
        unit: "boards right",
    },
    {
        id: "safe",
        title: "Safe or blunder",
        skill: "Checking before you move",
        how: "A move from your own games. Is it safe, or does it lose something?",
        unit: "calls right",
    },
    {
        id: "sprint",
        title: "Pattern sprint",
        skill: "Instant pattern recognition",
        how: "Easy tactics, one after another. Three misses end the round.",
        unit: "in a round",
    },
    {
        id: "ahead",
        title: "Look ahead",
        skill: "Calculation",
        how: "The board stands still. Play the moves in your head, then point to the winning reply.",
        unit: "seen",
    },
    {
        id: "knight",
        title: "Knight routes",
        skill: "Knight play",
        how: "Bring the knight to the target in as few jumps as possible, past guarded squares.",
        unit: "shortest routes",
    },
];
/** "Safe or blunder" is made from your own games, which the phone doesn't have. */
export const TRAINERS = GAMES.filter((g) => !PHONE || g.id !== "safe");

/** Random numbers you can repeat in tests. */
export type Rng = () => number;
export function seeded(seed: number): Rng {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
export function mix<T>(items: T[], rng: Rng): T[] {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

/** Pieces (not pawns, not kings) that no friendly piece protects. */
export function loosePieces(fen: string): string[] {
    const { board } = positionOf(fen);
    const covered = new Set<string>();
    for (const [sq, piece] of board)
        for (const to of attacks(piece, sq, board.occupied)) {
            const other = board.get(to);
            if (other && other.color === piece.color) covered.add(makeSquare(to));
        }
    const out: string[] = [];
    for (const [sq, piece] of board)
        if (piece.role !== "pawn" && piece.role !== "king" && !covered.has(makeSquare(sq)))
            out.push(makeSquare(sq));
    return out.sort();
}

/** Boards worth hunting on: some loose pieces, but not so many that it becomes counting. */
export function looseBoards(
    fens: string[],
    count: number,
    rng: Rng,
): { fen: string; loose: string[] }[] {
    const out: { fen: string; loose: string[] }[] = [];
    for (const fen of mix([...new Set(fens)], rng)) {
        let loose: string[];
        try {
            loose = loosePieces(fen);
        } catch {
            continue;
        }
        // Rooks still in their corners are nothing to hunt for.
        const interesting = loose.some((s) => !["a1", "h1", "a8", "h8"].includes(s));
        if (interesting && loose.length <= 6) out.push({ fen, loose });
        if (out.length === count) break;
    }
    return out;
}

export type SafeCard = { mistake: Mistake; uci: string; san: string; safe: boolean };

/** Your own serious mistakes, each shown either as the move you played or as the right move. */
export function safeCards(mistakes: Mistake[], count: number, rng: Rng): SafeCard[] {
    const usable = mistakes.filter(
        (m) => m.severity !== "inaccuracy" && m.bestUci && m.winAfter < 60,
    );
    return mix(usable, rng)
        .slice(0, count)
        .map((m) => {
            const safe = rng() < 0.5;
            return {
                mistake: m,
                safe,
                uci: safe ? m.bestUci : m.playedUci,
                san: safe ? m.bestSan : m.playedSan,
            };
        });
}

export type AheadCard = {
    fen: string;
    side: "white" | "black";
    /** Moves to play in your head. */
    given: string[];
    answer: { san: string; uci: string };
    /** Squares that count as right: the answer, and any move the engine rates as good. */
    squares: string[];
    /** Positions after each given move and the answer, to show afterwards. */
    after: { fen: string; uci: string }[];
    why: string;
};

/** Combinations from the lessons, with the last move left for you to see. */
export function aheadCards(
    steps: (TryStep & { also?: Record<number, string[]> })[],
    count: number,
    rng: Rng,
): AheadCard[] {
    const long = steps.filter((s) => s.solution.length >= 3);
    const cards = mix(long, rng)
        .slice(0, count)
        .map((s) => {
            // Always ends on one of your own moves.
            const last =
                s.solution.length % 2 === 1 ? s.solution.length - 1 : s.solution.length - 2;
            return {
                fen: s.fen,
                side: s.side,
                given: s.solution.slice(0, last).map((p) => p.san),
                answer: { san: s.solution[last].san, uci: s.solution[last].uci },
                squares: [s.solution[last].uci, ...(s.also?.[last] ?? [])].map((u) =>
                    u.slice(2, 4),
                ),
                after: s.solution.slice(0, last + 1).map((p) => ({ fen: p.fen, uci: p.uci })),
                why: s.why,
            };
        });
    // Shorter lines first, so the round warms up.
    return cards.sort((a, b) => a.given.length - b.given.length);
}

const KNIGHT = [
    [1, 2],
    [2, 1],
    [2, -1],
    [1, -2],
    [-1, -2],
    [-2, -1],
    [-2, 1],
    [-1, 2],
];
export function knightJumps(sq: string): string[] {
    const f = sq.charCodeAt(0) - 97;
    const r = Number(sq[1]) - 1;
    return KNIGHT.map(([df, dr]) => [f + df, r + dr])
        .filter(([a, b]) => a >= 0 && a < 8 && b >= 0 && b < 8)
        .map(([a, b]) => `${String.fromCharCode(97 + a)}${b + 1}`);
}

/** Fewest jumps from a to b without landing on a blocked square; null when impossible. */
export function shortestRoute(a: string, b: string, blocked: Set<string>): string[] | null {
    const prev = new Map<string, string | null>([[a, null]]);
    const queue = [a];
    while (queue.length) {
        const cur = queue.shift()!;
        if (cur === b) {
            const path: string[] = [];
            for (let s: string | null = b; s; s = prev.get(s) ?? null) path.unshift(s);
            return path;
        }
        for (const n of knightJumps(cur))
            if (!prev.has(n) && !blocked.has(n)) {
                prev.set(n, cur);
                queue.push(n);
            }
    }
    return null;
}

export type KnightCard = {
    from: string;
    to: string;
    pawns: string[];
    guarded: string[];
    best: number;
};

/** A white knight, black pawns, and the squares those pawns (and the pawns themselves) deny it. */
export function knightCard(level: number, rng: Rng): KnightCard {
    const all: string[] = [];
    for (let r = 1; r <= 8; r++) for (const f of "abcdefgh") all.push(`${f}${r}`);
    const pick = () => all[Math.floor(rng() * all.length)];
    const wanted = Math.min(6, 2 + Math.floor(level / 2));
    for (let tries = 0; tries < 400; tries++) {
        const from = pick();
        const to = pick();
        const pawns = [
            ...new Set(
                Array.from({ length: Math.min(8, 2 + level) }, pick).filter(
                    (s) => s !== from && s !== to && s[1] !== "1" && s[1] !== "8",
                ),
            ),
        ];
        const guarded = new Set<string>();
        for (const p of pawns)
            for (const s of attacks(
                { role: "pawn", color: "black" },
                parseSquare(p)!,
                positionOf("4k3/8/8/8/8/8/8/4K3 w - - 0 1").board.occupied,
            ))
                guarded.add(makeSquare(s));
        if (from === to || guarded.has(from) || guarded.has(to)) continue;
        const route = shortestRoute(from, to, new Set([...guarded, ...pawns]));
        if (route && route.length - 1 === wanted)
            return { from, to, pawns, guarded: [...guarded], best: wanted };
    }
    return { from: "g1", to: "e5", pawns: [], guarded: [], best: 2 };
}

/** FEN for a knight puzzle (no kings: it is only a picture). */
export function knightFen(knight: string, pawns: string[]): string {
    const at = new Map<string, string>([
        [knight, "N"],
        ...pawns.map((p) => [p, "p"] as [string, string]),
    ]);
    const rows: string[] = [];
    for (let r = 8; r >= 1; r--) {
        let row = "";
        let gap = 0;
        for (const f of "abcdefgh") {
            const p = at.get(`${f}${r}`);
            if (!p) gap++;
            else {
                row += `${gap || ""}${p}`;
                gap = 0;
            }
        }
        rows.push(row + (gap || ""));
    }
    return `${rows.join("/")} w - - 0 1`;
}

/** What to play next: the game that trains the pattern your mistakes show most, else the least played. */
export function suggestGame(weakTags: string[], rounds: Record<string, number>): GameId {
    const byTag: Record<string, GameId> = {
        hung_piece: "loose",
        moved_piece_en_prise: "safe",
        ignored_threat: "safe",
        removed_defender: "loose",
        missed_free_piece: "loose",
        allowed_fork: "safe",
        allowed_king_attack: "safe",
        missed_fork: "sprint",
        missed_mate: "sprint",
        missed_material: "ahead",
        lost_material: "ahead",
    };
    for (const t of weakTags) if (byTag[t]) return byTag[t];
    return [...TRAINERS].sort((a, b) => (rounds[a.id] ?? 0) - (rounds[b.id] ?? 0))[0].id;
}
