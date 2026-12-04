import { describe, expect, it } from "vitest";
import {
    type MistakeSchedule,
    nextSchedule,
    parseSchedule,
} from "@/components/coach/mistakeSchedule";

const day = (d: number, h = 18) => new Date(2026, 11, d, h, 0, 0);
const daysUntil = (s: MistakeSchedule, from: Date) =>
    Math.round(
        (new Date(s.due).getTime() -
            new Date(from.getFullYear(), from.getMonth(), from.getDate()).getTime()) /
            86_400_000,
    );

function run(outcomes: [number, "correct" | "correct_with_hint" | "wrong"][]) {
    let s: MistakeSchedule | null = null;
    for (const [d, o] of outcomes) s = nextSchedule(s, o, day(d)).schedule;
    return s!;
}

describe("mistake drill schedule", () => {
    it("never makes a drill due again the same day (the old 10-minute loop)", () => {
        for (const o of ["correct", "correct_with_hint", "wrong"] as const) {
            const s = nextSchedule(null, o, day(1)).schedule;
            expect(new Date(s.due).getTime()).toBeGreaterThan(day(1, 23).getTime());
        }
    });

    it("retires after 2 solves when the first try was clean", () => {
        const s = run([
            [1, "correct"],
            [2, "correct_with_hint"],
        ]);
        expect(s.retired).toBe(true);
        expect(daysUntil(s, day(2))).toBe(30);
    });

    it("retires after 3 solves on different days otherwise", () => {
        const a = run([
            [1, "correct_with_hint"],
            [2, "correct"],
        ]);
        expect(a.retired).toBe(false);
        expect(daysUntil(a, day(2))).toBe(3);
        const b = run([
            [1, "correct_with_hint"],
            [2, "correct"],
            [5, "correct"],
        ]);
        expect(b.retired).toBe(true);
    });

    it("ignores same-day retries", () => {
        const first = nextSchedule(null, "correct_with_hint", day(1, 9)).schedule;
        const again = nextSchedule(first, "correct", day(1, 20));
        expect(again.counted).toBe(false);
        expect(again.schedule).toEqual(first);
    });

    it("a miss takes back one solve and returns tomorrow", () => {
        const s = run([
            [1, "correct_with_hint"],
            [2, "correct"],
            [5, "wrong"],
        ]);
        expect(s.solves).toBe(1);
        expect(daysUntil(s, day(5))).toBe(1);
    });

    it("re-tests retired drills at 30, 90, then 180 days", () => {
        let s = run([
            [1, "correct"],
            [2, "correct"],
        ]);
        s = nextSchedule(s, "correct", day(10)).schedule;
        expect(s.retired).toBe(true);
        expect(daysUntil(s, day(10))).toBe(90);
        s = nextSchedule(s, "correct_with_hint", day(20)).schedule;
        expect(daysUntil(s, day(20))).toBe(180);
    });

    it("a missed re-test puts the drill back in rotation needing 2 more solves", () => {
        let s = run([
            [1, "correct_with_hint"],
            [2, "correct"],
            [4, "correct"],
        ]);
        expect(s.retired).toBe(true);
        s = nextSchedule(s, "wrong", day(9)).schedule;
        expect(s.retired).toBe(false);
        s = nextSchedule(s, "correct", day(10)).schedule;
        expect(s.retired).toBe(false);
        s = nextSchedule(s, "correct", day(12)).schedule;
        expect(s.retired).toBe(true);
    });

    it("treats old FSRS cards as new", () => {
        expect(parseSchedule('{"state":1,"reps":4}')).toBeNull();
        expect(parseSchedule(null)).toBeNull();
        expect(parseSchedule("not json")).toBeNull();
    });
});
