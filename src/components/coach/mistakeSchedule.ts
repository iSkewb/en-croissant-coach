// Schedule for "My mistakes" drills (unit-tested in src/utils/tests/mistakeSchedule.test.ts).
//
// Replaces the FSRS schedule the drills used before build 12. With ts-fsrs 3.x a new card
// rated Good or Hard is due again 10 minutes later, and Hard never leaves that learning
// step, so a few drills stayed due forever and filled every review session.
//
// Rules:
// - Only the first attempt of a (local) calendar day moves a drill along; same-day retries
//   are practice and leave the schedule alone.
// - A solve (with or without help) counts once per day. 3 solves on different days retire a
//   drill, or 2 if the very first attempt was clean.
// - Between solves: 1 day after the first, 3 days after the second.
// - A miss: one solve is taken back and the drill is due tomorrow.
// - Retired drills come back for a re-test after 30 days, then 90, then 180. Solving it keeps
//   it retired; missing it puts it back into the rotation, needing 2 more solves.

export type DrillOutcome = "correct" | "correct_with_hint" | "wrong";

export interface MistakeSchedule {
    v: 2;
    /** Days with a solve since the drill was (re)started. */
    solves: number;
    /** True if the very first attempt was a clean solve (retires after 2). */
    firstClean: boolean;
    /** Local date (YYYY-MM-DD) of the last attempt that counted. */
    lastDay: string | null;
    retired: boolean;
    /** Re-tests passed while retired. */
    retests: number;
    /** Next time it is due (ISO). */
    due: string;
}

export const STEP_DAYS = [1, 3];
export const RETEST_DAYS = [30, 90, 180];

export function localDay(d: Date): string {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
}

/** Start of the local day `days` after `now`. */
export function dayStart(now: Date, days: number): Date {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
    return d;
}

export function retireTarget(s: Pick<MistakeSchedule, "firstClean">): number {
    return s.firstClean ? 2 : 3;
}

/** Parse a stored card. Anything that isn't a v2 schedule (old FSRS cards) starts fresh. */
export function parseSchedule(json: string | null | undefined): MistakeSchedule | null {
    if (!json) return null;
    try {
        const raw = JSON.parse(json);
        if (raw && raw.v === 2) return raw as MistakeSchedule;
    } catch {
        // fall through
    }
    return null;
}

export interface ScheduleResult {
    schedule: MistakeSchedule;
    /** False when the attempt was a same-day retry and nothing changed. */
    counted: boolean;
    lapse: boolean;
}

export function nextSchedule(
    prev: MistakeSchedule | null,
    outcome: DrillOutcome,
    now = new Date(),
): ScheduleResult {
    const today = localDay(now);
    const solved = outcome !== "wrong";

    if (!prev) {
        const firstClean = outcome === "correct";
        const s: MistakeSchedule = {
            v: 2,
            solves: solved ? 1 : 0,
            firstClean,
            lastDay: today,
            retired: false,
            retests: 0,
            due: dayStart(now, solved ? STEP_DAYS[0] : 1).toISOString(),
        };
        return { schedule: s, counted: true, lapse: !solved };
    }

    if (prev.lastDay === today) {
        return { schedule: prev, counted: false, lapse: !solved };
    }

    const s: MistakeSchedule = { ...prev, lastDay: today };

    if (prev.retired) {
        if (solved) {
            s.retests = prev.retests + 1;
            const days = RETEST_DAYS[Math.min(s.retests, RETEST_DAYS.length - 1)];
            s.due = dayStart(now, days).toISOString();
        } else {
            s.retired = false;
            s.retests = 0;
            s.solves = Math.max(0, retireTarget(s) - 2);
            s.due = dayStart(now, 1).toISOString();
        }
        return { schedule: s, counted: true, lapse: !solved };
    }

    if (!solved) {
        s.solves = Math.max(0, prev.solves - 1);
        s.due = dayStart(now, 1).toISOString();
        return { schedule: s, counted: true, lapse: true };
    }

    s.solves = prev.solves + 1;
    if (s.solves >= retireTarget(s)) {
        s.retired = true;
        s.retests = 0;
        s.due = dayStart(now, RETEST_DAYS[0]).toISOString();
    } else {
        const step = STEP_DAYS[Math.min(s.solves - 1, STEP_DAYS.length - 1)];
        s.due = dayStart(now, step).toISOString();
    }
    return { schedule: s, counted: true, lapse: false };
}
