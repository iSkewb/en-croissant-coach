import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { buildOpeningLines } from "@/components/coach/studies/openingLines";
import {
    explorerUrl,
    mergeLines,
    openingSpecs,
    splitPgn,
} from "@/components/coach/studies/studyBuilder";
import { buildChapterPgn, type ChapterSpec } from "@/components/coach/studies/studyPgn";
import type { ExplorerPosition } from "@/utils/lichess/studies";
import { wikibooksTitle, wikibooksUrl } from "@/utils/lichess/studies";

const mv = (san: string, uci: string, white: number, draws: number, black: number) => ({
    san,
    uci,
    white,
    draws,
    black,
});
const pos = (moves: ReturnType<typeof mv>[]): ExplorerPosition => ({
    white: moves.reduce((s, m) => s + m.white, 0),
    draws: moves.reduce((s, m) => s + m.draws, 0),
    black: moves.reduce((s, m) => s + m.black, 0),
    moves,
});

// A tiny fake explorer for 1. d4 d5 (White to move at ply 2).
const tree: Record<string, ExplorerPosition> = {
    "d2d4 d7d5": pos([
        mv("Nc3", "b1c3", 300, 50, 200), // scores 0.59
        mv("c4", "c2c4", 200, 50, 250), // popular, scores 0.45: a "wrong" branch
    ]),
    "d2d4 d7d5 b1c3": pos([
        mv("Nf6", "g8f6", 200, 40, 160),
        mv("Bf5", "c8f5", 100, 20, 80),
        mv("e6", "e7e6", 5, 1, 4), // too rare
    ]),
    "d2d4 d7d5 b1c3 g8f6": pos([mv("Bf4", "c1f4", 200, 20, 100)]),
    "d2d4 d7d5 b1c3 c8f5": pos([mv("Bf4", "c1f4", 80, 10, 40)]),
};
const explore = async (ucis: string[]) => tree[ucis.join(" ")] ?? null;

describe("opening lines from statistics", () => {
    it("follows common replies, picks your best-scoring move, and keeps a worse popular one", async () => {
        const lines = await buildOpeningLines(explore, "white", {
            ucis: ["d2d4", "d7d5"],
            sans: ["d4", "d5"],
        });
        expect(lines.map((l) => l.sans.join(" "))).toEqual([
            "d4 d5 Nc3 Nf6 Bf4",
            "d4 d5 Nc3 Bf5 Bf4",
        ]);
        expect(lines[0].weight).toBeGreaterThan(lines[1].weight);
        expect(lines[0].alternatives).toEqual([
            expect.objectContaining({ index: 2, move: expect.objectContaining({ san: "c4" }) }),
        ]);
    });

    it("turns lines into chapters with the worse move as a wrong branch, and cites sources", async () => {
        const lines = await buildOpeningLines(explore, "white", {
            ucis: ["d2d4", "d7d5"],
            sans: ["d4", "d5"],
        });
        const specs = openingSpecs(lines, "white", "t");
        expect(specs[0].wrong[0]).toMatchObject({ index: 2, san: "c4" });
        expect(specs[0].wrong[0].comment).toMatch(/scores 45% for you, against 59% for Nc3/);
        const merged = mergeLines(
            specs,
            {
                chapters: [
                    {
                        key: specs[0].source,
                        name: "The Jobava setup",
                        hint: "Which knight eyes b5?",
                        move_comments: { "2": "Nc3 prepares Bf4 and Nb5.", "3": "not mine" },
                        wrong_comments: { "2": "c4 is a different opening." },
                        sources: [{ title: "Some article", url: "https://lichess.org/@/x/blog/y" }],
                    },
                ],
            },
            {
                [specs[0].source]: [
                    { title: "Lichess opening explorer", url: "https://lichess.org/a" },
                ],
            },
        );
        expect(merged[0].name).toBe("The Jobava setup");
        expect(merged[0].comments).toEqual({ 2: "Nc3 prepares Bf4 and Nb5." });
        expect(merged[0].wrong[0].comment).toMatch(/^c4 is a different opening\. c4 is played/);
        expect(merged[0].sources?.map((s) => s.url)).toEqual([
            "https://lichess.org/@/x/blog/y",
            "https://lichess.org/a",
        ]);
        const built = buildChapterPgn(merged[0]);
        expect("pgn" in built && built.pgn).toMatch(/Stuck\? Hint: Which knight eyes b5\?/);
        expect("pgn" in built && built.pgn).toMatch(/Sources: Some article https:\/\/lichess/);
        // Movetext is one line, so Lichess never breaks a sentence.
        expect("pgn" in built && built.pgn.trim().split("\n\n")[1]).not.toMatch(/\n/);
        // Second line has no answer: keeps its skeleton text.
        expect(merged[1].name).toBe(specs[1].name);
    });

    it("stops when the explorer has too few games", async () => {
        const lines = await buildOpeningLines(
            async () => pos([mv("e4", "e2e4", 5, 0, 5)]),
            "white",
            {
                ucis: [],
                sans: [],
            },
        );
        expect(lines).toEqual([]);
    });
});

describe("sources", () => {
    it("builds Wikibooks opening-theory titles", () => {
        expect(wikibooksTitle(["d4", "d5", "Nc3"])).toBe(
            "Chess_Opening_Theory/1._d4/1...d5/2._Nc3",
        );
        expect(wikibooksUrl(["e4"])).toBe(
            "https://en.wikibooks.org/wiki/Chess_Opening_Theory/1._e4",
        );
    });

    it("links the explorer at a position", () => {
        expect(explorerUrl("8/8/8/8/8/8/8/K6k w - - 0 1")).toBe(
            "https://lichess.org/analysis/standard/8/8/8/8/8/8/8/K6k_w_-_-_0_1#explorer",
        );
    });
});

describe("PGN import", () => {
    it("splits a file into named chapters", () => {
        const text = `[Event "Ch 1: Intro"]\n[White "?"]\n[Black "?"]\n\n1. d4 d5 *\n\n[White "A"]\n[Black "B"]\n[FEN "8/8/8/8/8/8/8/K6k b - - 0 1"]\n\n1... Kh2 *\n`;
        const ch = splitPgn(text, "course");
        expect(ch.map((c) => [c.name, c.side])).toEqual([
            ["Ch 1: Intro", "white"],
            ["A - B", "black"],
        ]);
        expect(ch[1].pgn).toMatch(/^\[White "A"\]/);
    });

    it("hint without intro still makes an intro comment", () => {
        const spec: ChapterSpec = {
            source: "x",
            name: "n",
            side: "white",
            fen: null,
            moves: ["e4"],
            comments: {},
            wrong: [],
            hint: "Take the centre",
        };
        const b = buildChapterPgn(spec);
        expect("pgn" in b && b.pgn).toMatch(/\{ Stuck\? Hint: Take the centre \} 1\. e4/);
    });
});
