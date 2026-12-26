// Stockfish in the browser, in a worker of its own so that the board never stutters.
import { makeSan } from "chessops/san";
import { parseUci } from "chessops";
import { positionFromFen } from "@/utils/chessops";
import type { DrillLine } from "@/utils/training";

/** Longest we wait for an answer. Phones stop workers in the background, without telling us. */
const TIMEOUT_MS = 30_000;
const PV_SAN = 10;
/** Scores stop here, and a mate counts as this much (same as the desktop app). */
const CEILING = 1000;

type Score = { cp: number; mate: number | null };

/** An `info` line as [line number, score, moves]; null when it holds no final score. */
export function parseInfo(line: string): [number, Score, string[]] | null {
    const m = /^info .*?\bscore (cp|mate) (-?\d+)(?! (?:lower|upper)bound)\b.*? pv (.+)$/.exec(
        line,
    );
    if (!m) return null;
    const n = Number(/ multipv (\d+)/.exec(line)?.[1] ?? 1);
    const v = Number(m[2]);
    const score =
        m[1] === "cp"
            ? { cp: Math.max(-CEILING, Math.min(CEILING, v)), mate: null }
            : { cp: v > 0 ? CEILING : -CEILING, mate: v };
    return [n, score, m[3].trim().split(/\s+/)];
}

function toSans(fen: string, ucis: string[]): string[] {
    const [pos] = positionFromFen(fen);
    const out: string[] = [];
    if (!pos) return out;
    for (const u of ucis.slice(0, PV_SAN)) {
        const m = parseUci(u);
        if (!m || !pos.isLegal(m)) break;
        out.push(makeSan(pos, m));
        pos.play(m);
    }
    return out;
}

let worker: Worker | null = null;
let queue: Promise<unknown> = Promise.resolve();

function start(): Worker {
    const at = (f: string) => new URL(`engine/${f}`, document.baseURI).href;
    const w = new Worker(`${at("stockfish.js")}#${encodeURIComponent(at("stockfish.wasm"))}`);
    w.postMessage("uci");
    w.postMessage("setoption name Hash value 32");
    return w;
}

function search(fen: string, depth: number, multipv: number): Promise<DrillLine[]> {
    const w = (worker ??= start());
    return new Promise((ok, fail) => {
        const found: DrillLine[] = [];
        const stop = () => {
            clearTimeout(timer);
            w.onmessage = null;
            w.onerror = null;
        };
        const broken = (why: string) => {
            stop();
            w.terminate();
            worker = null;
            fail(new Error(why));
        };
        const timer = setTimeout(() => broken("The engine did not answer."), TIMEOUT_MS);
        w.onerror = () => broken("The engine could not start.");
        w.onmessage = ({ data }) => {
            const line = String(data);
            if (line.startsWith("bestmove")) {
                stop();
                ok(found.filter(Boolean).map((l) => ({ ...l, pvSan: toSans(fen, l.pvUci) })));
                return;
            }
            const info = parseInfo(line);
            if (info) found[info[0] - 1] = { ...info[1], pvUci: info[2], pvSan: [] };
        };
        w.postMessage(`setoption name MultiPV value ${multipv}`);
        w.postMessage(`position fen ${fen}`);
        w.postMessage(`go depth ${depth}`);
    });
}

/** The best lines from a position, best first, scored for the side to move. */
export function analyse(fen: string, depth: number, multipv: number): Promise<DrillLine[]> {
    const [pos] = positionFromFen(fen);
    if (!pos) return Promise.reject(new Error("invalid position"));
    if (pos.isEnd()) return Promise.resolve([]);
    const run = () => search(fen, depth, multipv);
    // One search at a time. A stopped worker gets one fresh start.
    const result = queue.then(() => run().catch(run));
    queue = result.catch(() => {});
    return result;
}
