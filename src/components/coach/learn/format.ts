// The lesson text format. Lessons are plain text files (content/*.txt) so they are quick to
// write and easy to check: every position and move is replayed here, and
// scripts/verify-lessons.mjs runs Stockfish over every exercise.
//
//   == id | Title | level 1-6 | minutes
//   why: one line on why this matters
//   themes: fork, pin            puzzle themes to practise afterwards
//   tags: missed_fork            mistake patterns (from your games) this lesson treats
//   books: Author, Title; ...    further reading
//   B <fen> | w                  set the board ("start" = initial position); optional view side
//   L e4 e5 Nf3                  play moves on the board (stepped through by the reader)
//   A e2e4 d5r                   arrows and squares for the next text (r red, y yellow, b blue)
//   T Text shown beside the board (starts a new page)
//   Q Question for the player    (solve on the board)
//   S Nxe5 dxe5 Qxd8             solution; you play moves 1, 3, 5...
//   O Bxf7: reply to a tempting wrong move
//   H hint
//   W why the solution works
//   P win 8 | Prompt             play it out against the engine for 8 of your moves; "hold"
//                                keeps the balance, "win mate" goes on until mate
//   M Quiz question | right answer | wrong | wrong
//   W why
//   R takeaway rule
import { castlingSide, Chess } from "chessops/chess";
import { makeFen, parseFen } from "chessops/fen";
import { makeSan, parseSan } from "chessops/san";
import type { Move } from "chessops/types";
import { makeUci } from "chessops/util";

export const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

export type LinePly = { san: string; uci: string; fen: string };
export type Mark = { from: string; to?: string; brush: "green" | "red" | "yellow" | "blue" };

export type ReadStep = {
    kind: "read";
    text: string;
    fen: string | null;
    /** Moves played from `fen` before the text applies. */
    line: LinePly[];
    marks: Mark[];
    side: "white" | "black";
};
export type TryStep = {
    kind: "try";
    prompt: string;
    /** Moves played on the way to this board since the last page, "14...bxc4", or "". */
    lead: string;
    fen: string;
    solution: LinePly[];
    wrong: { san: string; text: string }[];
    hint: string | null;
    why: string;
    side: "white" | "black";
};
export type QuizStep = {
    kind: "quiz";
    question: string;
    /** As in TryStep. */
    lead: string;
    /** options[0] is right; the player shuffles them. */
    options: string[];
    why: string;
    fen: string | null;
    side: "white" | "black";
};
export type PlayStep = {
    kind: "play";
    /** "win": keep your advantage. "hold": do not get into trouble. */
    goal: "win" | "hold";
    /** How many moves you play, or null to go on until mate. */
    moves: number | null;
    prompt: string;
    fen: string;
    lead: string;
    why: string;
    side: "white" | "black";
};
export type Step = ReadStep | TryStep | PlayStep | QuizStep;

export type Lesson = {
    id: string;
    title: string;
    track: string;
    level: number;
    minutes: number;
    why: string;
    themes: string[];
    tags: string[];
    books: string[];
    steps: Step[];
    rules: string[];
};

export class LessonError extends Error {}

export function positionOf(fen: string): Chess {
    const setup = parseFen(fen);
    if (setup.isErr) throw new LessonError(`bad FEN ${fen}`);
    const pos = Chess.fromSetup(setup.value);
    if (pos.isErr) throw new LessonError(`impossible position ${fen}: ${pos.error.message}`);
    return pos.value;
}

/** Castling as king-to-g/c-file (e1g1), the way engines and the boards here write it. */
function standardUci(pos: Chess, move: Move): string {
    const uci = makeUci(move);
    if (!("from" in move) || pos.board.get(move.from)?.role !== "king") return uci;
    const side = castlingSide(pos, move);
    return side ? `${uci.slice(0, 2)}${side === "h" ? "g" : "c"}${uci[1]}` : uci;
}

export function playSans(fen: string, sans: string[]): LinePly[] {
    const pos = positionOf(fen);
    return sans.map((san) => {
        const move = parseSan(pos, san);
        if (!move) throw new LessonError(`illegal move ${san} in ${makeFen(pos.toSetup())}`);
        const clean = makeSan(pos, move);
        const uci = standardUci(pos, move);
        pos.play(move);
        return { san: clean, uci, fen: makeFen(pos.toSetup()) };
    });
}

/** Strip move numbers: "1.e4 e5 2. Nf3" -> ["e4","e5","Nf3"]. */
export function sanTokens(text: string): string[] {
    return text
        .replace(/\d+\.(\.\.)?/g, " ")
        .split(/\s+/)
        .filter(Boolean);
}

const BRUSH = { r: "red", y: "yellow", b: "blue", g: "green" } as const;

function parseMark(token: string): Mark {
    const m = token.match(/^([a-h][1-8])([a-h][1-8])?([rybg])?$/);
    if (!m) throw new LessonError(`bad mark ${token}`);
    const brush = m[3] ? BRUSH[m[3] as keyof typeof BRUSH] : "green";
    return m[2] ? { from: m[1], to: m[2], brush } : { from: m[1], brush };
}

const list = (v: string, sep = ",") =>
    v
        .split(sep)
        .map((s) => s.trim())
        .filter(Boolean);

/** "14...bxc4 15.Qg5" for a line that starts at `fen`. */
function numbered(fen: string | null, line: LinePly[]): string {
    if (!fen || line.length === 0) return "";
    const [, turn, , , , full] = fen.split(" ");
    const first = turn === "b" ? 1 : 0;
    return line
        .map((ply, i) => {
            const n = Number(full) + Math.floor((i + first) / 2);
            if ((i + first) % 2 === 0) return `${n}.${ply.san}`;
            return i === 0 ? `${n}...${ply.san}` : ply.san;
        })
        .join(" ");
}

export function parseLessons(track: string, source: string): Lesson[] {
    const lessons: Lesson[] = [];
    let cur: Lesson | null = null;
    let fen: string | null = null; // board after everything so far
    let base: string | null = null; // board the pending line starts from
    let side: "white" | "black" = "white";
    let line: LinePly[] = [];
    let marks: Mark[] = [];
    let last: Step | null = null;

    source.split(/\r?\n/).forEach((raw, n) => {
        const text = raw.trim();
        if (!text || text.startsWith("//")) return;
        try {
            if (text.startsWith("==")) {
                const [id, title, level, minutes] = list(text.slice(2), "|");
                cur = {
                    id,
                    title,
                    track,
                    level: Number(level),
                    minutes: Number(minutes ?? 8),
                    why: "",
                    themes: [],
                    tags: [],
                    books: [],
                    steps: [],
                    rules: [],
                };
                lessons.push(cur);
                fen = base = null;
                side = "white";
                line = [];
                marks = [];
                last = null;
                return;
            }
            if (!cur) throw new LessonError("text before the first lesson");
            const meta = text.match(/^(why|themes|tags|books):\s*(.*)$/);
            if (meta) {
                if (meta[1] === "why") cur.why = meta[2];
                else if (meta[1] === "books") cur.books = list(meta[2], ";");
                else cur[meta[1] as "themes" | "tags"] = list(meta[2]);
                return;
            }
            const key = text[0];
            const body = text.slice(1).trim();
            switch (text[1] === " " ? key : "") {
                case "B": {
                    const [f, s] = list(body, "|");
                    if (f === "none") {
                        // Text or a question about chess in general: no board beside it.
                        fen = base = null;
                        line = [];
                        marks = [];
                        break;
                    }
                    const pos = positionOf(f === "start" ? START_FEN : f);
                    fen = base = makeFen(pos.toSetup());
                    side = s ? (s === "b" ? "black" : "white") : pos.turn;
                    line = [];
                    marks = [];
                    break;
                }
                case "L": {
                    if (!fen) throw new LessonError("line without a board");
                    const plies = playSans(fen, sanTokens(body));
                    line.push(...plies);
                    fen = plies[plies.length - 1].fen;
                    break;
                }
                case "A":
                    marks = body.split(/\s+/).map(parseMark);
                    break;
                case "T":
                    last = { kind: "read", text: body, fen: base, line, marks, side };
                    cur.steps.push(last);
                    base = fen;
                    line = [];
                    marks = [];
                    break;
                case "Q":
                    if (!fen) throw new LessonError("question without a board");
                    last = {
                        kind: "try",
                        prompt: body,
                        lead: numbered(base, line),
                        fen,
                        solution: [],
                        wrong: [],
                        hint: null,
                        why: "",
                        side: positionOf(fen).turn,
                    };
                    cur.steps.push(last);
                    line = [];
                    marks = [];
                    break;
                case "P": {
                    if (!fen) throw new LessonError("game without a board");
                    const m = body.match(/^(win|hold)\s+(mate|\d+)\s*\|\s*(.+)$/);
                    if (!m) throw new LessonError(`bad game "${body}"`);
                    last = {
                        kind: "play",
                        goal: m[1] as PlayStep["goal"],
                        moves: m[2] === "mate" ? null : Number(m[2]),
                        prompt: m[3],
                        fen,
                        lead: numbered(base, line),
                        why: "",
                        side: positionOf(fen).turn,
                    };
                    cur.steps.push(last);
                    base = fen;
                    line = [];
                    marks = [];
                    break;
                }
                case "S":
                    if (last?.kind !== "try") throw new LessonError("solution without a question");
                    last.solution = playSans(last.fen, sanTokens(body));
                    fen = base = last.solution[last.solution.length - 1].fen;
                    break;
                case "O": {
                    if (last?.kind !== "try") throw new LessonError("reply without a question");
                    const k = body.indexOf(":");
                    const san = playSans(last.fen, [body.slice(0, k).trim()])[0].san;
                    last.wrong.push({ san, text: body.slice(k + 1).trim() });
                    break;
                }
                case "H":
                    if (last?.kind !== "try") throw new LessonError("hint without a question");
                    last.hint = body;
                    break;
                case "W":
                    if (!last || last.kind === "read")
                        throw new LessonError("why without a question");
                    last.why = body;
                    break;
                case "M": {
                    const [question, ...options] = list(body, "|");
                    if (options.length < 2) throw new LessonError("quiz needs options");
                    last = {
                        kind: "quiz",
                        question,
                        lead: numbered(base, line),
                        options,
                        why: "",
                        fen,
                        side,
                    };
                    cur.steps.push(last);
                    base = fen;
                    line = [];
                    marks = [];
                    break;
                }
                case "R":
                    cur.rules.push(body);
                    break;
                default:
                    throw new LessonError(`unknown line "${text.slice(0, 40)}"`);
            }
        } catch (e) {
            throw new LessonError(`${track}:${n + 1} (${cur?.id ?? "-"}): ${(e as Error).message}`);
        }
    });
    return lessons;
}

export const exercises = (l: Lesson) => l.steps.filter((s) => s.kind !== "read").length;
