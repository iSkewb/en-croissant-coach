// Pure helpers for the game review (unit-tested).
import type { GameReview, ReviewGrade, ReviewMove } from "@/utils/training";
import type { NamedRow } from "../learn/openings";

export const GRADES: Record<ReviewGrade, { label: string; color: string; mark: string }> = {
    brilliant: { label: "Brilliant", color: "cyan", mark: "!!" },
    great: { label: "Great find", color: "blue", mark: "!" },
    best: { label: "Best", color: "teal", mark: "" },
    excellent: { label: "Excellent", color: "teal", mark: "" },
    good: { label: "Good", color: "gray", mark: "" },
    forced: { label: "Forced", color: "gray", mark: "" },
    inaccuracy: { label: "Inaccuracy", color: "yellow", mark: "?!" },
    miss: { label: "Missed win", color: "orange", mark: "?" },
    mistake: { label: "Mistake", color: "orange", mark: "?" },
    blunder: { label: "Blunder", color: "red", mark: "??" },
};

export const isError = (g: ReviewGrade) =>
    g === "miss" || g === "mistake" || g === "blunder" || g === "inaccuracy";
export const isSerious = (g: ReviewGrade) => isError(g) && g !== "inaccuracy";

/** White's winning chances after a move, 0–100 (for the graph). */
export const whiteChance = (m: ReviewMove) => (m.color === "white" ? m.winAfter : 100 - m.winAfter);

export type Side = "white" | "black";

/** The move that swung the game most: the costliest serious error of either side. */
export function turningPoint(moves: ReviewMove[]): ReviewMove | null {
    const bad = moves.filter((m) => isSerious(m.grade));
    if (bad.length === 0) return null;
    return bad.reduce((a, b) => (b.winBefore - b.winAfter > a.winBefore - a.winAfter ? b : a));
}

export const moveNo = (ply: number) => `${Math.floor(ply / 2) + 1}${ply % 2 === 0 ? "." : "..."}`;

/** One sentence that says what decided the game. */
export function summary(review: GameReview, you: Side): string {
    const mine = review.moves.filter((m) => m.color === you);
    const serious = mine.filter((m) => isSerious(m.grade));
    const t = turningPoint(review.moves);
    if (!t)
        return "Neither side made a serious mistake. The game was decided by small things, so look at the plans rather than the tactics.";
    const who = t.color === you ? "your" : "your opponent's";
    const phase = t.phase === "opening" ? "in the opening" : `in the ${t.phase}`;
    const first = `The biggest moment was ${who} ${moveNo(t.ply)}${t.san} ${phase}.`;
    if (serious.length === 0) return `${first} You made no serious mistake yourself.`;
    const worst = (["opening", "middlegame", "endgame"] as const)
        .map((p) => ({ p, n: serious.filter((m) => m.phase === p).length }))
        .sort((a, b) => b.n - a.n)[0];
    const n = serious.length;
    return `${first} You made ${n} serious mistake${n === 1 ? "" : "s"}${
        n > 1 && worst.n === n
            ? `, all in the ${worst.p}`
            : n > 1 && worst.n > n / 2
              ? `, most of them in the ${worst.p}`
              : ""
    }.`;
}

/** What to say about one move, in plain sentences that come from checked facts. */
export function moveComment(m: ReviewMove, you: Side): string[] {
    const yours = m.color === you;
    if (m.grade === "forced") return ["The only legal move."];
    const out: string[] = [];
    if (isError(m.grade)) {
        out.push(...m.why);
        if (m.why.length === 0) {
            out.push(
                m.grade === "inaccuracy"
                    ? "Nothing is lost at once, but it makes the position a little harder to play."
                    : "There is no single tactic behind it. The position gets worse move by move after this.",
            );
        }
        if (m.bestSan)
            out.push(`${yours ? "Better was" : "They should have played"} ${m.bestSan}.`);
        return out;
    }
    out.push(...m.idea);
    if (m.grade === "great")
        out.push(
            `${yours ? "You found" : "They found"} the only move that keeps the position together.`,
        );
    if (m.grade === "brilliant")
        out.push(`${yours ? "You give" : "They give"} up material for more than it is worth.`);
    if (m.grade === "good" && m.bestSan)
        out.push(`Fine, though ${m.bestSan} was a little stronger.`);
    if (out.length === 0)
        out.push(
            m.grade === "best"
                ? "The engine's first choice too."
                : "A sound move that keeps everything together.",
        );
    return out;
}

/** The named opening a game followed longest. */
export function openingOf(
    sans: string[],
    rows: NamedRow[],
): { eco: string; name: string; plies: number } | null {
    const game = `${sans.join(" ")} `;
    let best: { eco: string; name: string; plies: number } | null = null;
    for (const [eco, name, moves] of rows) {
        if (!game.startsWith(`${moves} `)) continue;
        const plies = moves.split(" ").length;
        if (!best || plies > best.plies) best = { eco, name, plies };
    }
    return best;
}

export function gradeCounts(moves: ReviewMove[], side: Side): Record<ReviewGrade, number> {
    const out = Object.fromEntries(Object.keys(GRADES).map((g) => [g, 0])) as Record<
        ReviewGrade,
        number
    >;
    for (const m of moves) if (m.color === side) out[m.grade]++;
    return out;
}

export function evalText(m: ReviewMove): string {
    if (m.mate !== null) return `${m.mate > 0 ? "" : "-"}M${Math.abs(m.mate)}`;
    if (Math.abs(m.cp) >= 1000) return m.cp > 0 ? "+M" : "-M";
    return `${m.cp > 0 ? "+" : ""}${(m.cp / 100).toFixed(1)}`;
}

/** "win" | "loss" | "draw" from your side. */
export function outcome(result: string, color: Side): "win" | "loss" | "draw" | "open" {
    if (result === "1/2-1/2") return "draw";
    if (result === "1-0") return color === "white" ? "win" : "loss";
    if (result === "0-1") return color === "black" ? "win" : "loss";
    return "open";
}
