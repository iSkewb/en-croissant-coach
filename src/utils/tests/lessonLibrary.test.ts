import { describe, expect, test } from "vitest";
import {
    allChapters,
    BOOKS,
    chapterSource,
    levelForRating,
    loadLesson,
    openingGuides,
} from "@/components/coach/learn/catalog";
import alternatives from "@/components/coach/learn/data/alternatives.json";
import openings from "@/components/coach/learn/data/openings.json";
import { exercises, parseLessons, playSans, START_FEN } from "@/components/coach/learn/format";
import {
    addDays,
    bookProgress,
    finishRun,
    isDue,
    progressMap,
    suggestLesson,
} from "@/components/coach/learn/mastery";
import {
    guideLesson,
    lineLesson,
    type NamedRow,
    soundness,
} from "@/components/coach/learn/openings";
import {
    altKey,
    checkTry,
    ended,
    lineFen,
    onCourse,
    runSteps,
    scoreOf,
    shuffled,
    yourTurn,
} from "@/components/coach/learn/readerLogic";
import { TAG_LABELS } from "@/utils/training";

const LESSON = `== t | Test | 2 | 5
why: because
themes: fork
tags: missed_fork
B r3k2r/ppp2ppp/8/3N4/8/8/PPP2PPP/R3K2R w KQkq - 0 1
A d5c7 e8r
T Look.
Q Fork.
S Nxc7+ Kd7 Nxa8
O Nf6+: The pawn takes.
H c7
W Check first.
M Why? | right | wrong
W So.
R Rule one.`;

describe("format", () => {
    const [l] = parseLessons("tactics", LESSON);
    test("reads every kind of line", () => {
        expect(l.steps.map((s) => s.kind)).toEqual(["read", "try", "quiz"]);
        expect(exercises(l)).toBe(2);
        expect(l.rules).toEqual(["Rule one."]);
        const t = l.steps[1];
        if (t.kind !== "try") throw new Error();
        expect(t.solution.map((p) => p.san)).toEqual(["Nxc7+", "Kd7", "Nxa8"]);
        expect(t.wrong[0].san).toBe("Nf6+");
    });
    test("reports illegal moves with their line", () => {
        expect(() => parseLessons("x", "== a | A | 1\nB start\nL e4 e4")).toThrow(/x:3.*illegal/);
    });
    test("writes castling the way engines do", () => {
        const plies = playSans(START_FEN, "e4 e5 Nf3 Nc6 Bc4 Bc5 O-O".split(" "));
        expect(plies[6].uci).toBe("e1g1");
    });
    test("checks moves, listed alternatives and known mistakes", () => {
        const t = l.steps[1];
        if (t.kind !== "try") throw new Error();
        expect(checkTry(t, 0, "d5c7").kind).toBe("right");
        expect(checkTry(t, 0, "d5e3", ["d5e3"]).kind).toBe("also");
        expect(checkTry(t, 0, "d5f6")).toMatchObject({ kind: "wrong", text: "The pawn takes." });
        expect(checkTry(t, 0, "d5d6").kind).toBe("illegal");
        expect(checkTry(t, 2, "c7a8")).toMatchObject({ kind: "right", done: true });
    });
    test("reads positions to play out", () => {
        const [p] = parseLessons(
            "x",
            "== a | A | 1\nB 7k/8/8/8/8/8/8/R3K3 w - - 0 1\nP win mate | Mate.\nW So.\nP hold 8 | Hold.",
        );
        expect(p.steps[0]).toMatchObject({ kind: "play", goal: "win", moves: null, why: "So." });
        expect(p.steps[1]).toMatchObject({ kind: "play", goal: "hold", moves: 8, side: "white" });
    });
    test("judges a game by what is left of the advantage", () => {
        expect(onCourse("win", 900, 700)).toBe(true);
        expect(onCourse("win", 900, 0)).toBe(false);
        expect(onCourse("hold", 0, -60)).toBe(true);
        expect(onCourse("hold", 0, -400)).toBe(false);
        expect(ended("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1")).toBe("draw");
        expect(ended("7k/6Q1/6K1/8/8/8/8/8 b - - 0 1")).toBe("mate");
        expect(ended(START_FEN)).toBeNull();
    });
    test("a check holds only the exercises, and options keep their order", () => {
        expect(runSteps(l, true).map((s) => s.index)).toEqual([1, 2]);
        expect(scoreOf({ 1: true, 2: false })).toBe(50);
        const a = shuffled(["a", "b", "c", "d"], "q");
        expect(a).toEqual(shuffled(["a", "b", "c", "d"], "q"));
        expect([...a].sort()).toEqual(["a", "b", "c", "d"]);
    });
});

describe("the library", () => {
    const chapters = allChapters();
    test("every chapter can be read, teaches something and asks something", () => {
        expect(new Set(chapters.map((c) => c.id)).size).toBe(chapters.length);
        for (const c of chapters) {
            const l = loadLesson(c.id)!;
            expect(l.title, c.id).toBe(c.title);
            expect(l.why, c.id).not.toBe("");
            expect(l.rules.length, c.id).toBeGreaterThan(0);
            expect(exercises(l), c.id).toBeGreaterThan(0);
            for (const s of l.steps) {
                if (s.kind === "try") {
                    expect(s.solution.length, `${c.id}: ${s.prompt}`).toBeGreaterThan(0);
                    expect(s.why, `${c.id}: ${s.prompt}`).not.toBe("");
                }
                if (s.kind === "quiz")
                    expect(new Set(s.options).size, s.question).toBe(s.options.length);
            }
            for (const t of c.tags) expect(TAG_LABELS, `${c.id}: ${t}`).toHaveProperty(t);
        }
    });
    test("every chapter is hands-on: you play moves, not only read them", () => {
        for (const c of chapters) {
            const l = loadLesson(c.id)!;
            let moves = 0;
            for (const s of l.steps) {
                if (s.kind === "try") moves += Math.ceil(s.solution.length / 2);
                if (s.kind === "play") {
                    moves += s.moves ?? 10;
                    expect(s.why, `${c.id}: ${s.prompt}`).not.toBe("");
                }
                if (s.kind === "read" && s.fen)
                    for (let k = 0; k < s.line.length; k++)
                        if (yourTurn(lineFen(s.fen, s.line, k), s.side)) moves++;
            }
            expect(moves, c.id).toBeGreaterThanOrEqual(c.track === "games" ? 2 : 6);
        }
    });
    test("each book has chapters, and a chapter can be cut out of its book", () => {
        for (const b of BOOKS)
            expect(
                chapters.some((c) => c.track === b.id),
                b.id,
            ).toBe(true);
        expect(chapterSource(BOOKS[0].source, "nope")).toBeNull();
    });
    test("checked alternatives point at real exercises", () => {
        for (const key of Object.keys(alternatives)) {
            const [id, step, ply] = key.split(":");
            const s = loadLesson(id)?.steps[Number(step)];
            expect(s?.kind, key).toBe("try");
            if (s?.kind === "try") expect(s.solution.length, key).toBeGreaterThan(Number(ply));
            expect(altKey(id, Number(step), Number(ply))).toBe(key);
        }
    });
    test("every opening guide becomes a playable lesson", () => {
        const guides = openingGuides();
        expect(new Set(guides.map((g) => g.id)).size).toBe(guides.length);
        for (const g of guides) {
            const l = guideLesson(g);
            expect(g.vars.length, g.id).toBeGreaterThan(0);
            for (const s of l.steps)
                if (s.kind === "try") {
                    // You always start and end on your own move.
                    expect(s.solution.length % 2, `${g.id}: ${s.prompt}`).toBe(1);
                    expect(s.fen.split(" ")[1], g.id).toBe(g.side === "white" ? "w" : "b");
                }
        }
    });
    test("named lines are legal and get an honest verdict", () => {
        const rows = openings as unknown as NamedRow[];
        expect(rows.length).toBeGreaterThan(3600);
        for (const r of rows.filter((_, i) => i % 40 === 0)) {
            const l = lineLesson(r, "white");
            expect(l.steps[0].kind).toBe("read");
            playSans(START_FEN, [...r[2].split(" "), ...r[4].split(" ").filter(Boolean)]);
        }
        expect(soundness(30, "white").label).toBe("Sound");
        expect(soundness(250, "black").label).toBe("Refuted");
        expect(soundness(-150, "white").label).toBe("Risky");
    });
});

describe("mastery", () => {
    const today = "2026-12-23";
    test("each check on a later day moves a chapter up, and the gaps grow", () => {
        let p = finishRun(undefined, "a", 80, today);
        expect([p.stage, p.due]).toEqual([1, "2026-12-26"]);
        // Reading it again the same day proves nothing new.
        p = finishRun(p, "a", 100, today);
        expect([p.stage, p.due, p.best]).toEqual([1, "2026-12-26", 100]);
        p = finishRun(p, "a", 90, "2026-12-26");
        expect([p.stage, p.due]).toEqual([2, "2027-01-05"]);
        p = finishRun(p, "a", 40, "2027-01-05");
        expect([p.stage, p.due]).toEqual([1, "2027-01-07"]);
        expect(finishRun(undefined, "a", 30, today).stage).toBe(0);
    });
    test("dates and progress", () => {
        expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
        const p = finishRun(undefined, "a", 80, today);
        expect(isDue(p, today)).toBe(false);
        expect(isDue(p, "2026-12-26")).toBe(true);
        expect(bookProgress([{ id: "a" }, { id: "b" }], progressMap([p]))).toEqual({
            total: 2,
            learned: 1,
            mastered: 0,
            percent: 13,
        });
    });
    test("suggests checks first, then open chapters, then your weak spots, then your level", () => {
        const all = allChapters();
        const none = progressMap([]);
        const fork = suggestLesson(all, none, today, 2, ["missed_fork"], () => "Missed a fork");
        expect(fork).toMatchObject({ kind: "weakness" });
        expect(fork!.lesson.tags).toContain("missed_fork");
        const next = suggestLesson(all, none, today, 3)!;
        expect(next.kind).toBe("next");
        expect(next.lesson.level).toBe(2);
        const open = { ...finishRun(undefined, all[5].id, 0, today), stage: 0 };
        expect(suggestLesson(all, progressMap([open]), today, 2)).toMatchObject({
            kind: "continue",
            lesson: { id: all[5].id },
        });
        const due = finishRun(undefined, all[9].id, 90, "2026-12-01");
        expect(suggestLesson(all, progressMap([open, due]), today, 2)?.kind).toBe("check");
    });
    test("levels follow ratings", () => {
        expect([700, 1000, 1500, 2300].map(levelForRating)).toEqual([1, 2, 3, 6]);
    });
});
