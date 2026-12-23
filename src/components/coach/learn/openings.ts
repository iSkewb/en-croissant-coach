// Opening guides: a compact text format turned into lessons, plus the full index of named lines.
//
//   == id | Name | w or b (the side you play) | group | ECO | level
//   main: SAN moves
//   idea / plan / them: text
//   var: Name | SAN moves | text
//   trap: SAN moves | text
//   books: Author, Title; ...
import {
    type Lesson,
    LessonError,
    playSans,
    type ReadStep,
    sanTokens,
    START_FEN,
    type Step,
    type TryStep,
} from "./format";

export type OpeningLine = { name: string; sans: string[]; text: string };
export type OpeningGuide = {
    id: string;
    name: string;
    side: "white" | "black";
    group: string;
    eco: string;
    level: number;
    idea: string;
    plan: string;
    them: string;
    main: string[];
    vars: OpeningLine[];
    traps: OpeningLine[];
    books: string[];
};

export function parseGuides(source: string): OpeningGuide[] {
    const out: OpeningGuide[] = [];
    source.split(/\r?\n/).forEach((raw, n) => {
        const text = raw.trim();
        if (!text || text.startsWith("//")) return;
        try {
            if (text.startsWith("==")) {
                const [id, name, side, group, eco, level] = text
                    .slice(2)
                    .split("|")
                    .map((s) => s.trim());
                out.push({
                    id,
                    name,
                    side: side === "b" ? "black" : "white",
                    group,
                    eco,
                    level: Number(level),
                    idea: "",
                    plan: "",
                    them: "",
                    main: [],
                    vars: [],
                    traps: [],
                    books: [],
                });
                return;
            }
            const m = text.match(/^(main|idea|plan|them|var|trap|books):\s*(.*)$/);
            const g = out[out.length - 1];
            if (!m || !g) throw new LessonError(`unknown line "${text.slice(0, 40)}"`);
            const [, key, value] = m;
            const parts = value.split("|").map((s) => s.trim());
            if (key === "main") g.main = checked(value);
            else if (key === "var")
                g.vars.push({ name: parts[0], sans: checked(parts[1]), text: parts[2] });
            else if (key === "trap")
                g.traps.push({ name: "Trap to know", sans: checked(parts[0]), text: parts[1] });
            else if (key === "books") g.books = value.split(";").map((s) => s.trim());
            else g[key as "idea" | "plan" | "them"] = value;
        } catch (e) {
            throw new LessonError(`openings:${n + 1}: ${(e as Error).message}`);
        }
    });
    return out;
}

function checked(moves: string): string[] {
    return playSans(START_FEN, sanTokens(moves)).map((p) => p.san);
}

function read(text: string, side: "white" | "black", sans: string[], from = 0): ReadStep {
    const plies = playSans(START_FEN, sans);
    return {
        kind: "read",
        text,
        side,
        fen: from ? plies[from - 1].fen : START_FEN,
        line: plies.slice(from),
        marks: [],
    };
}

/** "Play it from memory": your moves of `sans` starting at your first move from ply `from`. */
function recall(
    prompt: string,
    why: string,
    side: "white" | "black",
    sans: string[],
    from: number,
    moves: number,
): TryStep | null {
    const plies = playSans(START_FEN, sans);
    let start = from;
    if ((start % 2 === 0) !== (side === "white")) start++;
    const solution = plies.slice(start, start + moves * 2 - 1);
    if (solution.length === 0) return null;
    // End on one of your own moves.
    if (solution.length % 2 === 0) solution.pop();
    return {
        kind: "try",
        lead: "",
        prompt,
        fen: start ? plies[start - 1].fen : START_FEN,
        solution,
        wrong: [],
        hint: "Think of the plan: develop, fight for the centre, get the king safe.",
        why,
        side,
    };
}

/** Where two lines split (first ply that differs). */
export function splitPly(a: string[], b: string[]): number {
    let k = 0;
    while (k < a.length && k < b.length && a[k] === b[k]) k++;
    return k;
}

export function guideLesson(g: OpeningGuide): Lesson {
    const steps: Step[] = [];
    const add = (s: Step | null) => s && steps.push(s);
    const half = Math.min(g.main.length, 8);
    add(read(g.idea, g.side, g.main.slice(0, half)));
    add(read(`Your plan: ${g.plan}`, g.side, g.main, half));
    add(read(`Your opponent's plan: ${g.them}`, g.side, g.main, g.main.length));
    add(
        recall(
            "Now play the main line yourself, from the first move.",
            "That is the backbone. The rest of the opening grows from it.",
            g.side,
            g.main,
            0,
            5,
        ),
    );
    add(
        recall(
            "Carry on from here.",
            "You know the main line. Knowing why each piece goes there matters more than the order.",
            g.side,
            g.main,
            10,
            5,
        ),
    );
    for (const v of g.vars) {
        const k = splitPly(g.main, v.sans);
        add(read(`${v.name}. ${v.text}`, g.side, v.sans, Math.max(0, k - 1)));
        add(recall(`${v.name}: play it from memory.`, v.text, g.side, v.sans, Math.max(k, 2), 3));
    }
    for (const t of g.traps) add(read(`${t.name}. ${t.text}`, g.side, t.sans, 0));
    return {
        id: `op-${g.id}`,
        title: g.name,
        track: "openings",
        level: g.level,
        minutes: 6 + g.vars.length * 3,
        why: g.idea.split(". ")[0].replace(/\.?$/, "."),
        themes: ["opening"],
        tags: [],
        books: g.books,
        steps,
        rules: [`Plan: ${g.plan}`, `Watch for: ${g.them}`],
    };
}

/** [eco, name, "e4 e5 ...", centipawns for White, engine continuation] */
export type NamedRow = [string, string, string, number, string];

export type Soundness = { label: string; color: string; text: string };

/** Honest verdict on a named line, from White's evaluation and whose idea the line is. */
export function soundness(cp: number, side: "white" | "black"): Soundness {
    const mine = side === "white" ? cp : -cp;
    const pawns = `${cp > 0 ? "+" : ""}${(cp / 100).toFixed(1)}`;
    if (mine >= 80) return { label: "Better for you", color: "teal", text: pawns };
    if (mine >= -60) return { label: "Sound", color: "green", text: pawns };
    if (mine >= -120) return { label: "Playable", color: "yellow", text: pawns };
    if (mine >= -200) return { label: "Risky", color: "orange", text: pawns };
    return { label: "Refuted", color: "red", text: pawns };
}

/** The side that chose the line: whoever made its last move. */
export const lineOwner = (sans: string): "white" | "black" =>
    sans.split(" ").length % 2 === 1 ? "white" : "black";

/** A named line as a small lesson: see it once, then play your side from memory. */
export function lineLesson(row: NamedRow, side: "white" | "black"): Lesson {
    const [eco, name, moves, cp] = row;
    const sans = moves.split(" ");
    const verdict = soundness(cp, side);
    const steps: Step[] = [
        read(
            `Watch the moves once. The engine's verdict for you: ${verdict.label.toLowerCase()} (${verdict.text}).`,
            side,
            sans,
        ),
    ];
    const try1 = recall(
        "Now play your moves from memory.",
        "Play it a few times over the next days and it stays.",
        side,
        sans,
        0,
        Math.ceil(sans.length / 2),
    );
    if (try1) steps.push(try1);
    return {
        id: `line-${eco}-${name}`,
        title: name,
        track: "openings",
        level: 2,
        minutes: 3,
        why: "",
        themes: ["opening"],
        tags: [],
        books: [],
        steps,
        rules: [],
    };
}
