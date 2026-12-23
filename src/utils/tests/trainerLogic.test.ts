import { describe, expect, test } from "vitest";
import { allChapters, loadLesson } from "@/components/coach/learn/catalog";
import type { TryStep } from "@/components/coach/learn/format";
import {
    aheadCards,
    knightCard,
    knightFen,
    knightJumps,
    looseBoards,
    loosePieces,
    safeCards,
    seeded,
    shortestRoute,
    suggestGame,
} from "@/components/coach/trainers/trainerLogic";

test("finds unprotected pieces of both colours", () => {
    // Rook a1 is protected by nothing, bishop c4 by the pawn on b3, knight e5 by nothing.
    expect(loosePieces("4k3/8/8/4n3/2B5/1P6/8/R6K w - - 0 1")).toEqual(["a1", "e5"]);
    // In the start position only the rooks are unprotected.
    expect(loosePieces("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1")).toEqual([
        "a1",
        "a8",
        "h1",
        "h8",
    ]);
    const boards = looseBoards(
        ["4k3/8/8/4n3/2B5/1P6/8/R6K w - - 0 1", "4k3/8/8/8/8/8/8/4K3 w - - 0 1", "bad"],
        5,
        seeded(1),
    );
    expect(boards).toHaveLength(1);
});

test("safe or blunder shows your move or the right one, never inaccuracies", () => {
    const m = (id: number, severity: string) =>
        ({
            id,
            severity,
            bestUci: "a",
            playedUci: "b",
            bestSan: "A",
            playedSan: "B",
            winAfter: 20,
        }) as any;
    const cards = safeCards(
        Array.from({ length: 30 }, (_, i) => m(i, i % 3 ? "blunder" : "inaccuracy")),
        12,
        seeded(3),
    );
    expect(cards).toHaveLength(12);
    expect(cards.every((c) => c.uci === (c.safe ? "a" : "b"))).toBe(true);
    expect(new Set(cards.map((c) => c.safe)).size).toBe(2);
});

test("look ahead leaves your own last move open", () => {
    const steps = allChapters()
        .filter((c) => c.track === "tactics")
        .flatMap((c) => loadLesson(c.id)!.steps)
        .filter((s): s is TryStep => s.kind === "try");
    const cards = aheadCards(steps, 8, seeded(5));
    expect(cards).toHaveLength(8);
    for (const c of cards) {
        expect(c.given.length % 2).toBe(0);
        expect(c.after).toHaveLength(c.given.length + 1);
        expect(c.after.at(-1)!.uci).toBe(c.answer.uci);
    }
});

describe("knight routes", () => {
    test("jumps and shortest routes", () => {
        expect(knightJumps("a1").sort()).toEqual(["b3", "c2"]);
        expect(shortestRoute("g1", "e5", new Set())!.length - 1).toBe(2);
        expect(shortestRoute("a1", "b3", new Set(["b3"]))).toBeNull();
    });
    test("cards can be solved in the promised number of jumps", () => {
        const rng = seeded(7);
        for (let level = 0; level < 8; level++) {
            const c = knightCard(level, rng);
            const blocked = new Set([...c.guarded, ...c.pawns]);
            expect(shortestRoute(c.from, c.to, blocked)!.length - 1).toBe(c.best);
            expect(blocked.has(c.to) || blocked.has(c.from)).toBe(false);
        }
    });
    test("draws the board", () => {
        expect(knightFen("g1", ["e5", "f5"])).toBe("8/8/8/4pp2/8/8/8/6N1 w - - 0 1");
    });
});

test("suggests the game for your weak spot, else the one you played least", () => {
    expect(suggestGame(["positional", "hung_piece"], {})).toBe("loose");
    expect(suggestGame([], { loose: 2, safe: 1, sprint: 0, ahead: 3, knight: 4 })).toBe("sprint");
});
