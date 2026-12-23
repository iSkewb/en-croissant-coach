// How a chapter becomes yours. Reading it once is not enough: a chapter is learned when you
// solve its exercises, and mastered only after you solve them again on later days, with the
// gaps growing each time (spaced retrieval). Pure and unit-tested.
import type { LessonProgress } from "@/utils/training";
import type { LessonInfo } from "./catalog";

export const PASS = 70;
export const STAGES = ["Started", "Learned", "Solid", "Strong", "Mastered"] as const;
/** Days until the next check, by the stage just reached. Mastered chapters rest for half a year. */
const NEXT_CHECK = [1, 3, 10, 30, 180];

export function addDays(date: string, days: number): string {
    const d = new Date(`${date}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
}

export const isDue = (p: LessonProgress | undefined, today: string) =>
    !!p && p.stage >= 1 && !!p.due && p.due <= today;

/** Progress after a finished run. `score` = share of exercises solved cleanly, 0–100. */
export function finishRun(
    prev: LessonProgress | undefined,
    lessonId: string,
    score: number,
    today: string,
): LessonProgress {
    const old = prev ?? {
        lessonId,
        stage: 0,
        due: null,
        best: 0,
        last: 0,
        runs: 0,
        step: 0,
    };
    const base = {
        ...old,
        lessonId,
        best: Math.max(old.best, score),
        last: score,
        step: 0,
        runs: old.runs + 1,
    };
    if (score < PASS)
        // Not there yet: one step back, and another look soon.
        return {
            ...base,
            stage: Math.max(old.stage > 0 ? 1 : 0, old.stage - 1),
            due: addDays(today, 2),
        };
    // Going over it again before the check is due is fine, but proves nothing new.
    if (old.stage > 0 && !isDue(old, today)) return base;
    const stage = Math.min(old.stage + 1, STAGES.length - 1);
    return { ...base, stage, due: addDays(today, NEXT_CHECK[stage]) };
}

export type ProgressMap = Map<string, LessonProgress>;
export const progressMap = (rows: LessonProgress[]): ProgressMap =>
    new Map(rows.map((r) => [r.lessonId, r]));

/** Share of a book you own: each chapter counts by its stage. */
export function bookProgress(chapters: { id: string }[], map: ProgressMap) {
    const stages = chapters.map((c) => map.get(c.id)?.stage ?? 0);
    return {
        total: chapters.length,
        learned: stages.filter((s) => s >= 1).length,
        mastered: stages.filter((s) => s >= 4).length,
        percent: chapters.length
            ? Math.round((stages.reduce((a, s) => a + s, 0) / (chapters.length * 4)) * 100)
            : 0,
    };
}

export type Suggestion = {
    lesson: LessonInfo;
    kind: "check" | "continue" | "weakness" | "next";
    reason: string;
};

/**
 * What to study now: checks that are due, then a chapter you left half-way, then a chapter that
 * treats what costs you most in your own games, then the next one at your level.
 */
export function suggestLesson(
    chapters: LessonInfo[],
    map: ProgressMap,
    today: string,
    level: number,
    weakTags: string[] = [],
    tagName: (t: string) => string = (t) => t,
): Suggestion | null {
    const due = chapters
        .filter((c) => isDue(map.get(c.id), today))
        .sort((a, b) => map.get(a.id)!.due!.localeCompare(map.get(b.id)!.due!))[0];
    if (due) return { lesson: due, kind: "check", reason: "Time to check that it stuck." };
    const open = chapters.find((c) => map.get(c.id)?.stage === 0);
    if (open) return { lesson: open, kind: "continue", reason: "You started this one." };
    const fresh = chapters.filter((c) => !map.has(c.id));
    for (const tag of weakTags) {
        const hit = fresh
            .filter((c) => c.tags.includes(tag) && c.level <= level + 1)
            .sort((a, b) => a.level - b.level)[0];
        if (hit)
            return {
                lesson: hit,
                kind: "weakness",
                reason: `Your games show it: ${tagName(tag).toLowerCase()}.`,
            };
    }
    // Next in level order. Chapters far below your level come after the ones that stretch you.
    const order = (c: LessonInfo) => (c.level >= level - 1 ? c.level : c.level + 10);
    const next = fresh
        .map((c, i) => ({ c, i }))
        .sort((a, b) => order(a.c) - order(b.c) || a.i - b.i)[0]?.c;
    return next ? { lesson: next, kind: "next", reason: "Next at your level." } : null;
}
