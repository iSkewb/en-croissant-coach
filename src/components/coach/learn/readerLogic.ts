// Pure rules of the lesson reader (unit-tested).
import { playUci, sameMove } from "../drillLogic";
import type { Lesson, Step, TryStep } from "./format";

export type Verdict =
    | { kind: "right"; fen: string; san: string; done: boolean }
    /** A different move that the engine rates as good as the lesson's move. */
    | { kind: "also"; fen: string; san: string }
    | { kind: "wrong"; fen: string; san: string; text: string | null }
    | { kind: "illegal" };

export const altKey = (lessonId: string, step: number, ply: number) => `${lessonId}:${step}:${ply}`;

/** Check your move at `ply` of the solution (0, 2, 4…). */
export function checkTry(
    step: TryStep,
    ply: number,
    uci: string,
    alternatives: string[] = [],
): Verdict {
    const fen = ply === 0 ? step.fen : step.solution[ply - 1].fen;
    const r = playUci(fen, uci);
    if (!r) return { kind: "illegal" };
    const want = step.solution[ply];
    if (sameMove(uci, want.uci))
        return { kind: "right", fen: r.fen, san: r.san, done: ply + 1 >= step.solution.length };
    // Any mate ends the game just as well.
    if (r.mate) return { kind: "right", fen: r.fen, san: r.san, done: true };
    if (alternatives.some((a) => sameMove(a, uci))) return { kind: "also", fen: r.fen, san: r.san };
    const known = ply === 0 ? step.wrong.find((w) => w.san === r.san) : undefined;
    return { kind: "wrong", fen: r.fen, san: r.san, text: known?.text ?? null };
}

/** Steps shown in a run: everything the first time, only the exercises when checking. */
export function runSteps(lesson: Lesson, check: boolean): { step: Step; index: number }[] {
    const all = lesson.steps.map((step, index) => ({ step, index }));
    return check ? all.filter((s) => s.step.kind !== "read") : all;
}

export function scoreOf(results: Record<number, boolean>): number {
    const v = Object.values(results);
    return v.length ? Math.round((v.filter(Boolean).length / v.length) * 100) : 100;
}

/** Shuffle that is stable for a given question, so options don't jump when the page redraws. */
export function shuffled<T>(items: T[], seed: string): T[] {
    let h = 2166136261;
    for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
        h = Math.imul(h ^ (h >>> 13), 16777619);
        const j = (h >>> 0) % (i + 1);
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}
