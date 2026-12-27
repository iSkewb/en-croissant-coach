// What Claude does in the app: read chess diagrams from a page, and answer questions about a
// position. It runs on your own Claude plan, and only when you press a button.
import { makeFen, parseFen } from "chessops/fen";
import { positionFromFen } from "@/utils/chessops";
import type { AskRequest } from "@/utils/training";
import { analyse } from "../engine";
import { legalMoves, replay } from "./book";

type Options = { images?: Blob[]; cache?: boolean };
type Sample = {
    (input: string, options?: Options): Promise<{ text: string }>;
    json<T>(input: string, options?: Options): Promise<T>;
};
type ClaudeApi = { use(name: string): Promise<unknown> };

async function sample(): Promise<Sample> {
    const claude = (window as { claude?: ClaudeApi }).claude;
    const s = (await claude?.use("sample").catch(() => null)) as Sample | null | undefined;
    if (!s) throw new Error("Claude is only available when you open this app inside Claude.");
    return s;
}

/** Plain words for the errors you can do something about. */
function explain(e: unknown): Error {
    const code = (e as { code?: string })?.code;
    const text: Record<string, string> = {
        not_granted: "Claude isn't allowed to help on this page. Reload it to be asked again.",
        rate_limited: "Your Claude limit is reached for now. Try again later.",
        images_unavailable: "Claude can't look at pages here. Try the Claude app or claude.ai.",
        image_rejected: "Claude could not read that picture. Try a smaller part of the page.",
        invalid_json: "Claude could not read that clearly. Try one diagram at a time.",
        refused: "Claude declined that one. Try asking in another way.",
        session_expired: "Sign in to Claude again.",
    };
    if (!code) return e instanceof Error ? e : new Error(String(e));
    return new Error(text[code] ?? "Claude could not answer just now. Try again in a moment.");
}

export type FoundPosition = {
    fen: string;
    label: string;
    /** The moves printed with it, as far as they are legal. */
    moves: string[];
    side: "white" | "black";
};

const READ = `You are given a picture from a chess book: a page, or part of one. List every chess diagram in it, in reading order.
Read each diagram square by square, row by row, from the top of the picture. Hatched or dark squares are often empty. If the board is printed from Black's side, turn it so that rank 8 is the first row.
Reply with only a JSON array, one object per diagram:
{"rows":["r.bqk..r", ... 8 strings of 8 characters, rank 8 first, file a first, White pieces KQRBNP, black pieces kqrbnp, "." for an empty square],
"turn":"w" or "b" (who moves next: from the text or the marker beside the diagram),
"label":"a short name from the page, such as Diagram 12 or Exercise 3",
"moves":["Nxe5","dxe5", ... the main line the page gives FROM this diagram, in standard English algebraic notation; empty when none is printed]}
Do not solve the position and do not guess moves that aren't printed. Reply [] when there is no diagram.`;

/** Turns Claude's answer into positions. Anything that isn't a full board is dropped. */
export function toPositions(raw: unknown): FoundPosition[] {
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((d, i): FoundPosition[] => {
        const rows: unknown = d?.rows;
        if (!Array.isArray(rows) || rows.length !== 8) return [];
        if (!rows.every((r) => typeof r === "string" && /^[KQRBNPkqrbnp.]{8}$/.test(r))) return [];
        const board = rows.map((r: string) => r.replace(/\.+/g, (m) => String(m.length))).join("/");
        const turn = d.turn === "b" ? "b" : "w";
        const home = (row: number, king: string, rook: string) =>
            rows[row][4] !== king
                ? ""
                : (rows[row][7] === rook ? king : "") +
                  (rows[row][0] === rook ? (king === "K" ? "Q" : "q") : "");
        const castling = home(7, "K", "R") + home(0, "k", "r") || "-";
        const setup = parseFen(`${board} ${turn} ${castling} - 0 1`);
        if (setup.isErr) return [];
        const fen = makeFen(setup.value);
        const sans = Array.isArray(d.moves) ? d.moves.map(String) : [];
        return [
            {
                fen,
                label: String(d.label || `Diagram ${i + 1}`).slice(0, 60),
                moves: legalMoves(fen, sans),
                side: turn === "w" ? "white" : "black",
            },
        ];
    });
}

export async function findPositions(picture: Blob): Promise<FoundPosition[]> {
    const s = await sample();
    try {
        return toPositions(await s.json<unknown>(READ, { images: [picture] }));
    } catch (e) {
        throw explain(e);
    }
}

const DEPTH = 14;
const pawns = (cp: number, mate: number | null) =>
    mate === null ? (cp / 100).toFixed(1) : mate > 0 ? `mate in ${mate}` : `mated in ${-mate}`;

/** Ask Coach: Stockfish looks first, then Claude puts it into words. */
export async function askCoach(q: AskRequest): Promise<string> {
    const [pos] = positionFromFen(q.fen);
    if (!pos) throw new Error("This position isn't legal, so the engine can't check it.");
    const lines = await analyse(q.fen, DEPTH, 3);
    // Moves you name in the question are checked as well.
    const named = [
        ...q.question.matchAll(/\b(?:O-O(?:-O)?|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?)/g),
    ]
        .flatMap((m) => legalMoves(q.fen, [m[0]]))
        .slice(0, 3);
    const tried = await Promise.all(
        [...new Set([...(q.playedUci ? [q.playedUci] : []), ...named])].map(async (uci) => {
            const after = replay({ start: q.fen, moves: [uci], at: 1 });
            const [best] = await analyse(after.fen, DEPTH, 1);
            return {
                move: after.san[0],
                eval_for_side_to_move: best
                    ? pawns(-best.cp, best.mate && -best.mate)
                    : "game over",
                best_reply: best?.pvSan.slice(0, 6).join(" ") ?? "",
                played: uci === q.playedUci,
            };
        }),
    );
    const brief = {
        fen: q.fen,
        player: q.side,
        to_move: pos.turn,
        last_moves: q.movesBefore.slice(-16).join(" "),
        engine_lines: lines.map((l) => ({
            eval_for_side_to_move: pawns(l.cp, l.mate),
            line: l.pvSan.slice(0, 8).join(" "),
        })),
        moves_in_question: tried,
        earlier: q.history.slice(-3),
        question: q.question.slice(0, 600),
    };
    const s = await sample();
    try {
        const { text } = await s(
            `You are the player's chess coach, talking about one position. Answer the question directly, in plain and friendly words for a club player rated about 1000: say the idea first, then the moves that prove it. Use only the engine lines given for concrete moves and evaluations; never invent a line, a threat or a score. General chess principles are fine. If the data doesn't answer the question, say so in one sentence and suggest a move to try on the board. Under 130 words, plain text, no headings, lists or markdown.\n\n${JSON.stringify(brief)}`,
            { cache: false },
        );
        return text.trim();
    } catch (e) {
        throw explain(e);
    }
}
