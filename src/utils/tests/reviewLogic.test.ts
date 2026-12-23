import { expect, test } from "vitest";
import {
    evalText,
    gradeCounts,
    moveComment,
    moveNo,
    openingOf,
    outcome,
    summary,
    turningPoint,
    whiteChance,
} from "@/components/coach/games/reviewLogic";
import type { GameReview, ReviewMove } from "@/utils/training";

const mv = (ply: number, over: Partial<ReviewMove> = {}): ReviewMove => ({
    ply,
    color: ply % 2 === 0 ? "white" : "black",
    uci: "e2e4",
    san: "e4",
    fenBefore: "",
    cp: 20,
    mate: null,
    winBefore: 52,
    winAfter: 52,
    grade: "best",
    phase: "middlegame",
    bestUci: "d2d4",
    bestSan: "d4",
    bestLine: [],
    bestLineUci: [],
    replyLine: [],
    replyLineUci: [],
    idea: [],
    why: [],
    ...over,
});
const review = (moves: ReviewMove[]): GameReview => ({
    gameId: "g",
    startFen: null,
    depth: 12,
    whiteAccuracy: 90,
    blackAccuracy: 60,
    moves,
});

test("finds the turning point and says whose it was", () => {
    const moves = [
        mv(0),
        mv(1, { grade: "mistake", winBefore: 50, winAfter: 36, san: "Nd4" }),
        mv(2, { grade: "blunder", winBefore: 64, winAfter: 10, san: "Qxb2" }),
    ];
    expect(turningPoint(moves)!.san).toBe("Qxb2");
    expect(summary(review(moves), "white")).toContain("your 2.Qxb2");
    expect(summary(review(moves), "white")).toContain("1 serious mistake.");
    expect(summary(review(moves), "black")).toContain("your opponent's 2.Qxb2");
    expect(summary(review([mv(0)]), "white")).toContain("Neither side");
});

test("comments use checked facts and speak to the right person", () => {
    const bad = mv(1, { grade: "blunder", why: ["Their queen is lost."], bestSan: "Nc6" });
    expect(moveComment(bad, "white")).toEqual([
        "Their queen is lost.",
        "They should have played Nc6.",
    ]);
    expect(moveComment({ ...bad, why: ["Your queen is lost."] }, "black")[1]).toBe(
        "Better was Nc6.",
    );
    expect(moveComment(mv(0, { idea: ["Develops the knight."] }), "white")).toEqual([
        "Develops the knight.",
    ]);
    for (const grade of [
        "forced",
        "best",
        "good",
        "great",
        "brilliant",
        "inaccuracy",
        "miss",
    ] as const)
        expect(moveComment(mv(0, { grade }), "white").length).toBeGreaterThan(0);
});

test("names the longest opening match", () => {
    const rows: any[] = [
        ["C20", "King's Pawn Game", "e4 e5", 0, ""],
        ["C44", "King's Knight", "e4 e5 Nf3", 0, ""],
        ["C40", "Other", "e4 e5 Nf3 d5", 0, ""],
    ];
    expect(openingOf(["e4", "e5", "Nf3", "Nc6"], rows)).toEqual({
        eco: "C44",
        name: "King's Knight",
        plies: 3,
    });
    expect(openingOf(["d4"], rows)).toBeNull();
});

test("small helpers", () => {
    expect(moveNo(0)).toBe("1.");
    expect(moveNo(3)).toBe("2...");
    expect(evalText(mv(0, { cp: -130 }))).toBe("-1.3");
    expect(evalText(mv(0, { cp: -1000, mate: -3 }))).toBe("-M3");
    expect(whiteChance(mv(1, { winAfter: 30 }))).toBe(70);
    expect(outcome("0-1", "black")).toBe("win");
    expect(outcome("*", "black")).toBe("open");
    expect(gradeCounts([mv(0), mv(1), mv(2)], "white").best).toBe(2);
});
