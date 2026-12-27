import { INITIAL_FEN } from "chessops/fen";
import { describe, expect, it } from "vitest";
import { bookFromPgn, exercises, lineTo, replay, type StudyBook } from "@/phone/library/book";
import { toPositions } from "@/phone/library/claude";
import { type Note, reviewed } from "@/phone/library/data";
import capablanca from "@/phone/library/data/capablanca.json";
import { topicOf } from "@/phone/library/shelf";

const ITALIAN = [
    "r.bqk..r",
    "pppp.ppp",
    "..n..n..",
    "..b.p...",
    "..B.P...",
    "..NP.N..",
    "PPP..PPP",
    "R.BQK..R",
];

describe("the Capablanca book", () => {
    const book = capablanca as unknown as StudyBook;
    it("plays every move that can be tapped", () => {
        let moves = 0;
        for (const c of book.chapters)
            c.nodes.forEach((n, i) => {
                const line = lineTo(c, i);
                expect(replay(line).san[line.at - 1], `${c.title} ${i}`).toBe(n[3]);
                moves++;
            });
        expect(moves).toBeGreaterThan(2900);
    });
    it("only points at moves and positions that exist", () => {
        for (const c of book.chapters) {
            expect(topicOf("capablanca", c)).toBeTruthy();
            const refs = c.blocks.flatMap((b) =>
                b[0] === "d" ? [b[1]] : b[1].flatMap((x) => (typeof x === "string" ? [] : [x[0]])),
            );
            for (const ref of refs) expect(ref < 0 ? c.roots[-1 - ref] : c.nodes[ref]).toBeTruthy();
        }
    });
});

describe("a PGN of your own", () => {
    const book = bookFromPgn(
        "x",
        "Two games",
        `[White "Anna"]\n[Black "Ben"]\n[Date "????.??.??"]\n\n1. e4 {King pawn.} e5 2. Nf3 (2. f4 exf4) Nc6 *\n\n[White "Cy"]\n[Black "Di"]\n\n1. d4 d5 1/2-1/2`,
    );
    it("becomes one chapter per game, with side lines", () => {
        expect(book.chapters).toHaveLength(2);
        const [c] = book.chapters;
        const text = JSON.stringify(c.blocks);
        expect(text).toContain("King pawn.");
        expect(text).not.toContain("?");
        const f4 = c.nodes.findIndex((n) => n[3] === "f4");
        expect(replay(lineTo(c, f4)).san.slice(0, 3)).toEqual(["e4", "e5", "f4"]);
        expect(exercises(c)[0].moves.map((n) => c.nodes[n][3])).toEqual(["e4", "e5", "Nf3", "Nc6"]);
    });
    it("has no games when the text has none", () => {
        expect(bookFromPgn("x", "t", "hello there").chapters.flatMap((c) => c.nodes)).toEqual([]);
    });
});

describe("diagrams Claude reads", () => {
    it("become a position with the printed moves that are legal", () => {
        const [p] = toPositions([
            { rows: ITALIAN, turn: "w", label: "Diagram 1", moves: ["Bg5", "h6", "Qh8"] },
        ]);
        expect(p.fen).toBe(
            "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQK2R w KQkq - 0 1",
        );
        expect(p.moves).toEqual(["c1g5", "h7h6"]);
        expect(p.side).toBe("white");
    });
    it("are dropped when the answer isn't a board", () => {
        const bad = [{ rows: ITALIAN.slice(1) }, { rows: ITALIAN.map(() => "xxxxxxxx") }, null];
        expect(toPositions(bad)).toEqual([]);
        expect(toPositions("no")).toEqual([]);
    });
});

describe("notebook review", () => {
    it("waits longer after each clean solve and starts again after a miss", () => {
        const on = (d: string) => new Date(`${d}T12:00`);
        const note = { level: 0, due: "2026-12-27", fen: INITIAL_FEN } as Note;
        const a = reviewed(note, true, on("2026-12-27"));
        const b = reviewed(a, true, on("2026-12-28"));
        const c = reviewed(b, false, on("2026-12-31"));
        expect([a.due, b.due, c.due]).toEqual(["2026-12-28", "2026-12-31", "2027-01-01"]);
        expect(c.level).toBe(0);
    });
});
