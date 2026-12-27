// Collects the files the phone version serves as they are, in public-phone/ (not in git):
// the board and pieces, and a Stockfish that runs in the browser.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const VERSION = "18.0.8";
const FILES = [
  [
    "stockfish-18-lite-single.js",
    "stockfish.js",
    "5243fd9b276cab7dfe3ad1d43ab9ead73568fac76468c614242977a210c4a391",
  ],
  [
    "stockfish-18-lite-single.wasm",
    "stockfish.wasm",
    "a8fbc05ec6920b56d7485826dcb02c5ffd2826bcbf751cf973046f237a9096f1",
  ],
];

const root = resolve(import.meta.dirname, "..");
const out = join(root, "public-phone");
const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

for (const f of ["pieces/maestro.css", "board/wood4.jpg", "logo.png"])
  cpSync(join(root, "public", f), join(out, f));

// Scanned books hold their pages in picture formats that the PDF reader decodes with these.
for (const f of ["openjpeg.wasm", "jbig2.wasm", "qcms_bg.wasm"])
  cpSync(join(root, "node_modules/pdfjs-dist/wasm", f), join(out, "pdf", f));

const engine = join(out, "engine");
const ready = FILES.every(
  ([, name, hash]) => existsSync(join(engine, name)) && sha(join(engine, name)) === hash,
);
if (!ready) {
  mkdirSync(engine, { recursive: true });
  const tmp = mkdtempSync(join(tmpdir(), "coach-engine-"));
  try {
    const [{ filename }] = JSON.parse(
      execFileSync("npm", ["pack", `stockfish@${VERSION}`, "--json"], {
        cwd: tmp,
        encoding: "utf8",
      }),
    );
    for (const [source, name, hash] of FILES) {
      execFileSync("tar", ["-xzf", filename, `package/bin/${source}`], { cwd: tmp });
      const file = join(tmp, "package/bin", source);
      if (sha(file) !== hash) throw new Error(`${source} is not the file we expect`);
      cpSync(file, join(engine, name));
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
console.log("public-phone is ready");
