import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import {
    chaptersToRemove,
    checkSpec,
    mergeExplain,
    parseCreateAnswer,
    sameOpening,
    weekKey,
} from "@/components/coach/studies/studyBuilder";
import {
    buildChapterPgn,
    type ChapterSpec,
    gameMatches,
    mistakeChapter,
    sanLineToUci,
} from "@/components/coach/studies/studyPgn";
import { parseChapterRefs } from "@/utils/lichess/studies";
import type { Mistake, StudyChapter } from "@/utils/training";

const base: ChapterSpec = {
    source: "lesson:x:1",
    name: "Jobava basics",
    side: "white",
    fen: null,
    moves: ["d4", "d5", "Nc3", "Nf6", "Bf4"],
    intro: "Develop fast {with} the knight first.",
    comments: { 2: "Nc3 before c4 is the Jobava idea." },
    wrong: [{ index: 2, san: "c4", comment: "That is the Queen's Gambit, a different opening." }],
    outro: "Rule: knights before bishops.",
};

describe("chapter PGN", () => {
    it("builds a gamebook PGN with intro, comments, wrong branch and outro", () => {
        const r = buildChapterPgn(base);
        if ("error" in r) throw new Error(r.error);
        expect(r.pgn).toContain('[Event "Jobava basics"]');
        expect(r.pgn).not.toContain("[FEN");
        const text = r.pgn.replace(/\s+/g, " ");
        expect(text).toContain(
            "{ Develop fast with the knight first. } 1. d4 d5 2. Nc3 { Nc3 before c4",
        );
        expect(text).toContain("( 2. c4 { That is the Queen's Gambit, a different opening. } )");
        expect(text).toContain("2... Nf6 3. Bf4 { Rule: knights before bishops. } *");
    });

    it("numbers moves from a FEN with black to move and writes FEN headers", () => {
        const fen = "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2";
        const r = buildChapterPgn({
            ...base,
            side: "black",
            fen,
            moves: ["Nc6", "Bb5", "a6"],
            comments: { 0: "Defend e5." },
            wrong: [{ index: 0, san: "Qg5", line: ["Nxg5"], comment: "Loses the queen." }],
            intro: undefined,
            outro: undefined,
        });
        if ("error" in r) throw new Error(r.error);
        expect(r.pgn).toContain(`[FEN "${fen}"]`);
        const text = r.pgn.replace(/\s+/g, " ");
        expect(text).toContain(
            "2... Nc6 { Defend e5. } ( 2... Qg5 { Loses the queen. } 3. Nxg5 ) 3. Bb5 a6 *",
        );
    });

    it("refuses illegal lines", () => {
        expect("error" in buildChapterPgn({ ...base, moves: ["d4", "d4"] })).toBe(true);
    });

    it("turns one of your mistakes into a chapter", () => {
        const m = {
            id: 7,
            fenBefore: "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2",
            playerColor: "black",
            playedUci: "d8g5",
            playedSan: "Qg5",
            bestUci: "b8c6",
            bestSan: "Nc6",
            bestLine: "Nc6 Bb5 a6 Ba4 Nf6 O-O Be7",
            refutationLine: "Nxg5 h6",
            opponent: "Bob",
            opening: "King's Pawn",
            date: "2026-11-30",
            tags: ["hung_piece"],
        } as unknown as Mistake;
        const spec = mistakeChapter(m);
        expect(spec.source).toBe("mistake:7");
        expect(spec.side).toBe("black");
        expect(spec.moves).toEqual(["Nc6", "Bb5", "a6", "Ba4", "Nf6"]);
        expect(spec.wrong[0]).toMatchObject({ index: 0, san: "Qg5", line: ["Nxg5", "h6"] });
        expect("error" in buildChapterPgn(spec)).toBe(false);
    });
});

describe("opening matching", () => {
    it("matches games by UCI prefix", () => {
        const sig = sanLineToUci(["d4", "d5", "Nc3", "Nf6", "Bf4"])!.join(" ");
        expect(sig).toBe("d2d4 d7d5 b1c3 g8f6 c1f4");
        expect(gameMatches("d2d4 d7d5 b1c3 g8f6 c1f4 e7e6", [sig])).toBe(true);
        expect(gameMatches("d2d4 d7d5 c1f4", [sig])).toBe(false);
        expect(sameOpening(["d2d4 d7d5 b1c3"], [sig])).toBe(true);
        expect(sameOpening(["d2d4 d7d5 c1f4"], [sig])).toBe(false);
    });
});

describe("Claude answers", () => {
    it("merges explain text only on your move indexes", () => {
        const [s] = mergeExplain(
            [{ ...base, source: "mistake:1", wrong: [{ index: 0, san: "c4", comment: "x" }] }],
            {
                chapters: [
                    {
                        key: "mistake:1",
                        name: "Knight first",
                        intro: "Find the developing move.",
                        move_comments: {
                            "0": "Takes the centre.",
                            "1": "their move, ignored",
                            "9": "out of range",
                        },
                        wrong_comment: "It drops a pawn.",
                        outro: "Rule: develop.",
                    },
                ],
            },
        );
        expect(s.name).toBe("Knight first");
        expect(s.comments[0]).toBe("Takes the centre.");
        expect(s.comments[1]).toBeUndefined();
        expect(s.comments[9]).toBeUndefined();
        expect(s.wrong[0].comment).toContain("It drops a pawn.");
        expect(s.outro).toBe("Rule: develop.");
    });

    it("parses a created study and its opening signature", () => {
        const p = parseCreateAnswer(
            {
                kind: "opening",
                title: "Jobava London",
                side: "white",
                signature: ["d4", "d5", "Nc3", "Nf6", "Bf4"],
                chapters: [
                    {
                        name: "Main idea",
                        moves: ["d4", "d5"],
                        move_comments: { "0": "Centre." },
                        wrong: [],
                    },
                ],
            },
            "abc",
        );
        expect(p.title).toBe("Coach: Jobava London");
        expect(p.signatures).toEqual(["d2d4 d7d5 b1c3 g8f6 c1f4"]);
        expect(p.specs[0].source).toBe("lesson:abc:1");
        expect(p.specs[0].comments[0]).toBe("Centre.");
    });
});

describe("Stockfish check", () => {
    it("cuts a line at the first of your moves that loses too much", async () => {
        // Every position is about equal, except after White's 3rd move (Qh5?? here).
        const spec: ChapterSpec = {
            ...base,
            moves: ["d4", "d5", "Nc3", "Nf6", "Qd3", "e6"],
            comments: { 0: "a", 2: "b", 4: "c" },
            wrong: [],
        };
        const bad = "rnbqkb1r/ppp1pppp/5n2/3p4/3P4/2NQ4/PPP1PPPP/R1B1KBNR b KQkq - 3 3";
        const analyse = vi.fn(async (fen: string) =>
            fen === bad ? { cp: 400, mate: null } : { cp: 20, mate: null },
        );
        const r = await checkSpec(spec, analyse);
        expect(r?.moves).toEqual(["d4", "d5", "Nc3"]);
        expect(r?.comments).toEqual({ 0: "a", 2: "b" });
        expect(r?.outro).toBeUndefined();
    });

    it("drops a line with fewer than two good moves of yours", async () => {
        const analyse = vi.fn(async () => ({ cp: 20, mate: null }));
        const r = await checkSpec({ ...base, moves: ["d4"] }, analyse);
        expect(r).toBeNull();
    });
});

describe("study upkeep", () => {
    it("frees room under 64 chapters, retired drills first", () => {
        const ch = (i: number, source: string): StudyChapter => ({
            id: i,
            studyId: 1,
            source,
            name: "",
            pgn: "",
            lichessChapterId: `c${i}`,
            createdAt: null,
        });
        const existing = Array.from({ length: 62 }, (_, i) => ch(i, `mistake:${i}`));
        const out = chaptersToRemove(existing, 4, new Set([30, 40]));
        expect(out.map((c) => c.id)).toEqual([30, 40]);
        expect(chaptersToRemove(existing, 1, new Set())).toEqual([]);
    });

    it("reads chapter ids from a study PGN export", () => {
        const pgn = `[Event "x"]\n[ChapterName "Chapter 1"]\n[ChapterURL "https://lichess.org/study/AbCdEfGh/ZZZZ1111"]\n\n*\n\n[ChapterName "Find Nc6"]\n[ChapterURL "https://lichess.org/study/AbCdEfGh/YYYY2222"]\n\n*\n`;
        expect(parseChapterRefs(pgn)).toEqual([
            { id: "ZZZZ1111", name: "Chapter 1" },
            { id: "YYYY2222", name: "Find Nc6" },
        ]);
    });

    it("keys weeks by the chosen start day", () => {
        expect(weekKey(new Date(2026, 11, 3), 1)).toBe("2026-11-30"); // Thu -> Mon
        expect(weekKey(new Date(2026, 10, 30), 1)).toBe("2026-11-30"); // Monday itself
        expect(weekKey(new Date(2026, 11, 6), 1)).toBe("2026-11-30"); // Sunday
    });
});
