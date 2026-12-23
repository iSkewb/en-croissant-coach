// Builds src/components/coach/learn/data/openings.json: every named opening line in
// src-tauri/data/*.tsv (the CC0 Lichess opening names) with a Stockfish verdict and the
// engine's main continuation. Run: node scripts/build-opening-catalog.mjs [stockfish path]
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { Chess } from "chessops/chess";
import { makeFen } from "chessops/fen";
import { makeSanAndPlay, parseSan } from "chessops/san";
import { parseUci } from "chessops/util";

const ENGINE = process.argv[2] ?? "stockfish";
const WORKERS = Number(process.env.WORKERS ?? 3);
const NODES = Number(process.env.NODES ?? 400_000);
const OUT = "src/components/coach/learn/data/openings.json";

const rows = ["a", "b", "c", "d", "e"].flatMap((f) =>
  readFileSync(`src-tauri/data/${f}.tsv`, "utf8")
    .trim()
    .split("\n")
    .slice(1)
    .map((l) => l.split("\t")),
);

function engine() {
  const p = spawn(ENGINE);
  const rl = createInterface({ input: p.stdout });
  let onLine = () => {};
  rl.on("line", (l) => onLine(l));
  p.stdin.write("uci\nsetoption name Hash value 64\n");
  return {
    go: (fen) =>
      new Promise((res) => {
        let last = null;
        onLine = (l) => {
          if (l.startsWith("info") && l.includes(" pv ")) last = l;
          if (l.startsWith("bestmove")) res(last);
        };
        p.stdin.write(`position fen ${fen}\ngo nodes ${NODES}\n`);
      }),
    quit: () => p.stdin.write("quit\n"),
  };
}

const out = new Array(rows.length);
let next = 0;
async function work() {
  const e = engine();
  while (next < rows.length) {
    const k = next++;
    const [eco, name, pgn] = rows[k];
    const pos = Chess.default();
    const sans = pgn.split(/\s+/).filter((t) => !/^\d+\.+$/.test(t));
    for (const s of sans) {
      const m = parseSan(pos, s);
      if (!m) throw new Error(`${name}: ${s}`);
      pos.play(m);
    }
    const white = pos.turn === "white";
    const info = pos.isEnd() ? null : await e.go(makeFen(pos.toSetup()));
    let cp = 0;
    const pv = [];
    if (info) {
      const [, kind, v] = info.match(/score (cp|mate) (-?\d+)/);
      cp = kind === "cp" ? Number(v) : Math.sign(Number(v)) * 1000;
      if (!white) cp = -cp;
      for (const u of info.split(" pv ")[1].split(" ").slice(0, 6)) {
        pv.push(makeSanAndPlay(pos, parseUci(u)));
      }
    } else if (pos.isCheckmate()) cp = white ? -1000 : 1000;
    out[k] = [eco, name, sans.join(" "), cp, pv.join(" ")];
    if (k % 250 === 0) console.log(k, rows.length);
  }
  e.quit();
}
await Promise.all(Array.from({ length: WORKERS }, work));
mkdirSync("src/components/coach/learn/data", { recursive: true });
writeFileSync(OUT, `[\n${out.map((r) => JSON.stringify(r)).join(",\n")}\n]\n`);
console.log("done", out.length);
