// Checks every lesson exercise with Stockfish and records other moves that are just as good
// (src/components/coach/learn/data/alternatives.json), so a player is never told that a
// winning move is wrong. Also checks that every "play it out" board fits its goal. Exits with an error when a lesson's own move is not good enough.
// Run: node scripts/verify-lessons.mjs [stockfish] [only-this-track]
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { transformWithOxc } from "vite";

const ENGINE = process.argv[2] ?? "stockfish";
const ONLY = process.argv[3];
const NODES = Number(process.env.NODES ?? 1_200_000);
const WORKERS = Number(process.env.WORKERS ?? 4);
const DIR = "src/components/coach/learn";
const OUT = `${DIR}/data/alternatives.json`;
/** Win-chance points a lesson move may lose against the engine's favourite. */
const MAX_DROP = 6;
/** Moves this close to the lesson move are accepted too. */
const ALSO_GOOD = 4;
/** Where a "play it out" board has to start (centipawns for the player). */
const PLAY_START = { win: [230, Infinity], hold: [-90, 300] };
/** An exercise that ends worse than this is lost, whatever the text says. */
const LOST = -300;

const code = (await transformWithOxc(readFileSync(`${DIR}/format.ts`, "utf8"), "format.ts")).code;
const tmp = `node_modules/.lesson-format.mjs`;
writeFileSync(tmp, code);
const { parseLessons } = await import(pathToFileURL(tmp).href);

const win = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);

function engine() {
  const p = spawn(ENGINE);
  const rl = createInterface({ input: p.stdout });
  let onLine = () => {};
  rl.on("line", (l) => onLine(l));
  p.stdin.write("uci\nsetoption name Hash value 128\nsetoption name MultiPV value 5\n");
  return {
    go: (fen, only) =>
      new Promise((res) => {
        const best = new Map();
        onLine = (l) => {
          const m = l.match(/multipv (\d+) score (cp|mate) (-?\d+).* pv (.*)$/);
          if (m && !/ (lower|upper)bound/.test(l))
            best.set(Number(m[1]), {
              cp:
                m[2] === "cp"
                  ? Math.max(-1500, Math.min(1500, +m[3]))
                  : Math.sign(+m[3]) * (3000 - Math.abs(+m[3])),
              mate: m[2] === "mate" ? +m[3] : null,
              pv: m[4].split(" "),
            });
          if (l.startsWith("bestmove"))
            res([...best.entries()].sort((a, b) => a[0] - b[0]).map((x) => x[1]));
        };
        p.stdin.write(
          `ucinewgame\nposition fen ${fen}\ngo nodes ${NODES}${only ? ` searchmoves ${only}` : ""}\n`,
        );
      }),
    quit: () => p.stdin.write("quit\n"),
  };
}

const jobs = [];
for (const f of readdirSync(`${DIR}/content`).filter(
  (x) => x.endsWith(".txt") && !x.startsWith("openings-"),
)) {
  const track = f.replace(".txt", "");
  if (ONLY && ONLY !== track) continue;
  // Chapter by chapter, so one run lists every chapter that does not parse.
  const text = readFileSync(`${DIR}/content/${f}`, "utf8");
  const lessons = text
    .split(/^(?=== )/m)
    .filter((chapter) => chapter.startsWith("== "))
    .flatMap((chapter) => {
      try {
        return parseLessons(track, chapter);
      } catch (e) {
        console.log("PARSE", e.message);
        process.exitCode = 1;
        return [];
      }
    });
  for (const l of lessons)
    l.steps.forEach((s, i) => {
      if (s.kind === "play") jobs.push({ l, i, k: 0, fen: s.fen, s });
      if (s.kind !== "try") return;
      for (let k = 0; k < s.solution.length; k += 2)
        jobs.push({ l, i, k, fen: k ? s.solution[k - 1].fen : s.fen, ply: s.solution[k], s });
    });
}

const alts = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {};
if (ONLY)
  for (const k of Object.keys(alts))
    if (jobs.some((j) => k.startsWith(`${j.l.id}:`))) delete alts[k];
if (!ONLY) for (const k of Object.keys(alts)) delete alts[k];
const report = [];
let next = 0;
async function work() {
  const e = engine();
  while (next < jobs.length) {
    const j = jobs[next++];
    const lines = await e.go(j.fen);
    if (j.s.kind === "play") {
      const [low, high] = PLAY_START[j.s.goal];
      const cp = lines[0]?.cp;
      const bad = cp === undefined || cp < low || cp > high;
      report.push({
        bad,
        text: `${bad ? "BAD " : "ok  "} ${j.l.track}/${j.l.id}:${j.i} play "${j.s.goal}" starts at ${cp} ${j.fen}`,
      });
      continue;
    }
    const mine = lines.find((x) => x.pv[0] === j.ply.uci) ?? (await e.go(j.fen, j.ply.uci))[0];
    const top = lines[0];
    if (!top || !mine) {
      report.push({ j, bad: true, text: `NOLINE ${j.l.id}:${j.i}:${j.k} ${j.ply.san} ${j.fen}` });
      continue;
    }
    const drop = win(top.cp) - win(mine.cp);
    // With a mate on the board only another mate (at most one move slower) counts.
    const also = lines
      .filter((x) => x.pv[0] !== j.ply.uci)
      .filter((x) =>
        mine.mate > 0 ? x.mate > 0 && x.mate <= mine.mate : win(mine.cp) - win(x.cp) <= ALSO_GOOD,
      )
      .map((x) => x.pv[0]);
    if (also.length) alts[`${j.l.id}:${j.i}:${j.k}`] = also;
    const bad =
      drop > MAX_DROP || (top.mate > 0 && !(mine.mate > 0) && mine.cp < 900) || mine.cp < LOST;
    report.push({
      j,
      bad,
      text: `${bad ? "BAD " : also.length ? "alt " : "ok  "} ${j.l.track}/${j.l.id}:${j.i}:${j.k} ${j.ply.san} ${mine.mate ? "#" + mine.mate : mine.cp} | best ${top.pv.slice(0, 6).join(" ")} ${top.mate ? "#" + top.mate : top.cp} ${also.length ? "also " + also.join(",") : ""} ${bad || also.length > 2 ? j.fen : ""}`,
    });
  }
  e.quit();
}
await Promise.all(Array.from({ length: WORKERS }, work));
report.sort((a, b) => a.text.localeCompare(b.text));
for (const r of report) if (r.bad || process.env.VERBOSE) console.log(r.text);
writeFileSync(OUT, `${JSON.stringify(Object.fromEntries(Object.entries(alts).sort()), null, 1)}\n`);
const bad = report.filter((r) => r.bad).length;
console.log(
  `${report.length} exercises checked, ${bad} not good enough, ${Object.keys(alts).length} with alternatives`,
);
if (bad) process.exitCode = 1;
