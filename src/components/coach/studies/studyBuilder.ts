// Makes Coach's Lichess studies (build 12): picks material, has Claude write the lesson text,
// checks lines with Stockfish, and sends chapters to Lichess.
//
// Studies on Lichess (all private):
// - "Coach: My mistakes": one study that grows by 8 chapters a week from your newest mistakes.
// - "Coach: <opening>": one per opening you ask for. It starts with lesson chapters and then
//   grows with the opening mistakes from your own games in that opening.
// - "Coach: <topic>": anything else you ask for, made once.
import { INITIAL_FEN } from "chessops/fen";
import {
    createStudy,
    deleteChapter,
    importChapter,
    LichessAuthError,
    listChapters,
} from "@/utils/lichess/studies";
import { getWinChance } from "@/utils/score";
import { type Mistake, type Study, type StudyChapter, training } from "@/utils/training";
import {
    buildChapterPgn,
    type ChapterSpec,
    gameMatches,
    mistakeChapter,
    playSanLine,
    type Side,
    sanLineToUci,
} from "./studyPgn";

export const MISTAKES_TITLE = "Coach: My mistakes";
export const WEEKLY_CHAPTERS = 8;
export const MAX_CHAPTERS = 64;
/** A requested line is cut at the first of your moves that loses more than this (win %). */
export const MAX_DROP = 6;
const CHECK_DEPTH = 16;

export type Progress = (msg: string) => void;

// ---------- Claude text ----------

type ExplainAnswer = {
    chapters: {
        key: string;
        name?: string;
        intro?: string;
        move_comments?: Record<string, string>;
        wrong_comment?: string;
        outro?: string;
    }[];
};

/** Ask Claude to write the words for chapters made from your games. Keeps the skeleton text on failure. */
export async function writeMistakeLessons(
    specs: ChapterSpec[],
    mistakes: Mistake[],
    progress: Progress = () => {},
): Promise<ChapterSpec[]> {
    if (specs.length === 0) return specs;
    progress("Writing the lessons with Claude…");
    const byId = new Map(mistakes.map((m) => [`mistake:${m.id}`, m]));
    const material = {
        chapters: specs.map((s) => {
            const m = byId.get(s.source);
            return {
                key: s.source,
                side: s.side,
                fen: s.fen,
                moves: s.moves,
                wrong: s.wrong[0]
                    ? { san: s.wrong[0].san, refutation: s.wrong[0].line ?? [] }
                    : null,
                tags: m?.tags ?? [],
                opening: m?.opening ?? null,
                eval_before_cp: m?.evalBeforeCp,
                eval_after_cp: m?.evalAfterCp,
            };
        }),
    };
    let answer: ExplainAnswer;
    try {
        answer = JSON.parse(await training.studyWrite("explain", JSON.stringify(material)));
    } catch (e) {
        progress(`Claude couldn't write the text (${String(e)}); using short notes instead.`);
        return specs;
    }
    return mergeExplain(specs, answer);
}

export function mergeExplain(specs: ChapterSpec[], answer: ExplainAnswer): ChapterSpec[] {
    const byKey = new Map((answer.chapters ?? []).map((c) => [c.key, c]));
    return specs.map((s) => {
        const c = byKey.get(s.source);
        if (!c) return s;
        const comments: Record<number, string> = { ...s.comments };
        for (const [k, v] of Object.entries(c.move_comments ?? {})) {
            const i = Number(k);
            if (Number.isInteger(i) && i >= 0 && i < s.moves.length && i % 2 === 0 && v)
                comments[i] = v;
        }
        return {
            ...s,
            name: c.name?.trim() ? c.name.trim().slice(0, 60) : s.name,
            intro: c.intro?.trim()
                ? `${s.intro ? `${s.intro.split(".")[0]}. ` : ""}${c.intro.trim()}`
                : s.intro,
            comments,
            wrong: s.wrong.map((w, i) =>
                i === 0 && c.wrong_comment
                    ? { ...w, comment: `You played this in the game. ${c.wrong_comment}` }
                    : w,
            ),
            outro: c.outro?.trim() || s.outro,
        };
    });
}

// ---------- Stockfish check for requested lines ----------

export type Analyse = (fen: string) => Promise<{ cp: number; mate: number | null } | null>;

function povCp(l: { cp: number; mate: number | null }): number {
    if (l.mate !== null) return l.mate > 0 ? 10000 : -10000;
    return l.cp;
}

/**
 * Cut a line at the first of your moves that loses more than MAX_DROP win-% against the best move
 * (Stockfish). Returns null if fewer than `minMoves` of your moves survive.
 */
export async function checkSpec(
    spec: ChapterSpec,
    analyse: Analyse,
    minMoves = 2,
): Promise<ChapterSpec | null> {
    const start = spec.fen ?? INITIAL_FEN;
    const line = playSanLine(start, spec.moves);
    if (!line) return null;
    const firstMine = (start.split(" ")[1] === "b" ? "black" : "white") === spec.side ? 0 : 1;
    let keep = line.sans.length;
    for (let i = firstMine; i < line.sans.length; i += 2) {
        const before = await analyse(line.fens[i]);
        const after = await analyse(i + 1 < line.fens.length ? line.fens[i + 1] : line.end);
        if (!before || !after) continue;
        const best = povCp(before);
        const mine = -povCp(after);
        if (getWinChance(best) - getWinChance(mine) > MAX_DROP) {
            keep = i;
            break;
        }
    }
    // End on one of your moves.
    while (keep > 0 && (keep - 1 - firstMine) % 2 !== 0) keep--;
    const mineCount = Math.ceil((keep - firstMine) / 2);
    if (keep <= firstMine || mineCount < minMoves) return null;
    return {
        ...spec,
        moves: line.sans.slice(0, keep),
        comments: Object.fromEntries(
            Object.entries(spec.comments).filter(([k]) => Number(k) < keep),
        ),
        wrong: spec.wrong.filter((w) => w.index < keep && (w.index - firstMine) % 2 === 0),
        outro: keep === line.sans.length ? spec.outro : undefined,
    };
}

// ---------- requested studies ----------

type CreateAnswer = {
    kind?: "opening" | "topic";
    title?: string;
    side?: Side;
    signature?: string[];
    chapters?: {
        name?: string;
        fen?: string | null;
        moves?: string[];
        intro?: string;
        move_comments?: Record<string, string>;
        wrong?: { index: number; san: string; comment: string }[];
        outro?: string;
    }[];
};

export type PlannedStudy = {
    kind: "opening" | "topic";
    title: string;
    side: Side;
    signatures: string[];
    specs: ChapterSpec[];
    dropped: number;
};

export function parseCreateAnswer(answer: CreateAnswer, stamp: string): PlannedStudy {
    const side: Side = answer.side === "black" ? "black" : "white";
    const kind = answer.kind === "opening" ? "opening" : "topic";
    const sig = kind === "opening" ? sanLineToUci(answer.signature ?? []) : null;
    const specs: ChapterSpec[] = (answer.chapters ?? []).map((c, n) => ({
        source: `lesson:${stamp}:${n + 1}`,
        name: (c.name ?? `Lesson ${n + 1}`).slice(0, 60),
        side,
        fen: c.fen && c.fen.trim() ? c.fen.trim() : null,
        moves: c.moves ?? [],
        intro: c.intro,
        comments: Object.fromEntries(
            Object.entries(c.move_comments ?? {})
                .map(([k, v]) => [Number(k), v] as [number, string])
                .filter(([k, v]) => Number.isInteger(k) && !!v),
        ),
        wrong: (c.wrong ?? []).filter((w) => Number.isInteger(w.index) && w.san && w.comment),
        outro: c.outro,
    }));
    const title = (answer.title ?? "Lesson").replace(/^Coach:\s*/i, "").slice(0, 60);
    return {
        kind,
        title: `Coach: ${title}`,
        side,
        signatures: sig && sig.length >= 2 ? [sig.join(" ")] : [],
        specs,
        dropped: 0,
    };
}

/** Same opening if one signature is a prefix of the other (at least 3 plies in common). */
export function sameOpening(a: string[], b: string[]): boolean {
    return a.some((x) =>
        b.some((y) => {
            const p = x.split(" ");
            const q = y.split(" ");
            const n = Math.min(p.length, q.length);
            return n >= 3 && p.slice(0, n).join(" ") === q.slice(0, n).join(" ");
        }),
    );
}

// ---------- sending ----------

export type SendResult = { study: Study; sent: number; failed: string[] };

async function ensureLichessStudy(
    token: string,
    study: Study,
): Promise<{ study: Study; created: boolean }> {
    if (study.lichessId) return { study, created: false };
    const lichessId = await createStudy(token, study.title);
    const saved = { ...study, lichessId };
    saved.id = await training.studySave(saved);
    return { study: saved, created: true };
}

/** Make room under Lichess's 64-chapter limit: retired drills' chapters go first, then the oldest. */
export function chaptersToRemove(
    existing: StudyChapter[],
    incoming: number,
    retired: Set<number>,
): StudyChapter[] {
    const onLichess = existing.filter((c) => c.lichessChapterId);
    const excess = onLichess.length + incoming - MAX_CHAPTERS;
    if (excess <= 0) return [];
    const isRetired = (c: StudyChapter) => {
        const m = c.source.match(/^mistake:(\d+)$/);
        return !!m && retired.has(Number(m[1]));
    };
    const order = [...onLichess.filter(isRetired), ...onLichess.filter((c) => !isRetired(c))];
    return order.slice(0, excess);
}

/** Send chapters to the study on Lichess (creating the study if needed) and remember them. */
export async function sendChapters(
    token: string,
    study: Study,
    specs: ChapterSpec[],
    progress: Progress = () => {},
): Promise<SendResult> {
    const failed: string[] = [];
    const built = specs
        .map((spec) => ({ spec, built: buildChapterPgn(spec) }))
        .filter(({ spec, built }) => {
            if ("error" in built) failed.push(`${spec.name}: ${built.error}`);
            return !("error" in built);
        }) as { spec: ChapterSpec; built: { pgn: string } }[];
    if (built.length === 0) return { study, sent: 0, failed };

    let { study: st, created } = await ensureLichessStudy(token, study);
    const existing = await training.studyChapters(st.id!);
    const retired = new Set(await training.retiredMistakes());
    for (const old of chaptersToRemove(existing, built.length, retired)) {
        await deleteChapter(token, st.lichessId!, old.lichessChapterId!).catch(() => undefined);
        await training.studyDeleteChapter(old.id!);
    }

    const importedIds: string[] = [];
    let sent = 0;
    for (const [n, { spec, built: b }] of built.entries()) {
        progress(`Sending chapter ${n + 1} of ${built.length} to Lichess…`);
        let ref;
        try {
            ref = await importChapter(token, st.lichessId!, b.pgn, {
                name: spec.name,
                orientation: spec.side,
            });
        } catch (e) {
            if (e instanceof LichessAuthError) throw e;
            // The study may have been deleted on Lichess: make a new one once, then retry.
            if (n === 0 && !created && /\b404\b/.test(String(e))) {
                ({ study: st, created } = await ensureLichessStudy(token, {
                    ...st,
                    lichessId: null,
                }));
                ref = await importChapter(token, st.lichessId!, b.pgn, {
                    name: spec.name,
                    orientation: spec.side,
                });
            } else {
                failed.push(`${spec.name}: ${String(e)}`);
                continue;
            }
        }
        importedIds.push(ref.id);
        await training.studySaveChapter({
            id: null,
            studyId: st.id!,
            source: spec.source,
            name: spec.name,
            pgn: b.pgn,
            lichessChapterId: ref.id,
            createdAt: null,
        });
        sent++;
    }

    // A new study starts with an empty "Chapter 1": remove it.
    if (created && importedIds.length > 0) {
        const chapters = await listChapters(token, st.lichessId!).catch(() => []);
        for (const c of chapters) {
            if (!importedIds.includes(c.id))
                await deleteChapter(token, st.lichessId!, c.id).catch(() => undefined);
        }
    }
    return { study: st, sent, failed };
}

// ---------- the three flows ----------

async function findOrNewMistakesStudy(): Promise<Study> {
    const all = await training.studies();
    return (
        all.find((s) => s.kind === "mistakes") ?? {
            id: null,
            kind: "mistakes",
            title: MISTAKES_TITLE,
            topic: null,
            lichessId: null,
            signatures: [],
            side: null,
            createdAt: null,
            updatedAt: null,
            chapterCount: 0,
        }
    );
}

async function mistakeSpecs(mistakes: Mistake[], progress: Progress) {
    const specs = mistakes.map((m) => mistakeChapter(m)).filter((s) => s.moves.length > 0);
    return writeMistakeLessons(specs, mistakes, progress);
}

/** Add this week's chapters (or `mistakes`, e.g. one from "Send to Lichess") to "Coach: My mistakes". */
export async function addMistakeChapters(
    token: string,
    progress: Progress = () => {},
    mistakes?: Mistake[],
): Promise<SendResult> {
    progress("Picking your mistakes…");
    const list = mistakes ?? (await training.studyCandidates([], null, WEEKLY_CHAPTERS));
    const study = await findOrNewMistakesStudy();
    if (list.length === 0) return { study, sent: 0, failed: [] };
    const specs = await mistakeSpecs(list, progress);
    return sendChapters(token, study, specs, progress);
}

/** Add new opening mistakes from your games to each opening study. */
export async function growOpeningStudies(
    token: string,
    progress: Progress = () => {},
): Promise<number> {
    const studies = (await training.studies()).filter((s) => s.kind === "opening" && s.lichessId);
    if (studies.length === 0) return 0;
    const games = await training.studyGames(300);
    let total = 0;
    for (const st of studies) {
        const ids = games
            .filter(
                ([, color, startFen, moves]) =>
                    !startFen && color === st.side && gameMatches(moves, st.signatures),
            )
            .map(([id]) => id);
        if (ids.length === 0) continue;
        const mistakes = await training.studyCandidates(ids, "opening", 4);
        if (mistakes.length === 0) continue;
        progress(
            `Adding ${mistakes.length} position${mistakes.length === 1 ? "" : "s"} from your games to ${st.title}…`,
        );
        const specs = await mistakeSpecs(mistakes, progress);
        total += (await sendChapters(token, st, specs, progress)).sent;
    }
    return total;
}

/** "Make me a lesson on…": Claude designs it, Stockfish checks it, Lichess gets it. */
export async function requestStudy(
    token: string,
    request: string,
    analyse: Analyse,
    progress: Progress = () => {},
): Promise<SendResult & { dropped: number }> {
    progress("Claude is planning the study…");
    const lines = await training.repLines().catch(() => []);
    const material = {
        request,
        player: {
            rating: "about 750 rapid",
            plays: "London System as White, Scandinavian (3...Qa5) as Black",
        },
        repertoire: lines.slice(0, 40).map((l) => ({ side: l.side, name: l.name })),
    };
    const answer = JSON.parse(
        await training.studyWrite("create", JSON.stringify(material)),
    ) as CreateAnswer;
    const plan = parseCreateAnswer(answer, Date.now().toString(36));

    progress("Checking every line with Stockfish…");
    const checked: ChapterSpec[] = [];
    for (const [n, spec] of plan.specs.entries()) {
        progress(`Checking line ${n + 1} of ${plan.specs.length} with Stockfish…`);
        const ok = await checkSpec(spec, analyse, spec.fen ? 1 : 2);
        if (ok) checked.push(ok);
    }
    const dropped = plan.specs.length - checked.length;
    if (checked.length === 0) {
        throw new Error(
            "None of the lines passed the Stockfish check. Try asking a bit differently.",
        );
    }

    const all = await training.studies();
    const existing =
        plan.kind === "opening" && plan.signatures.length
            ? all.find(
                  (s) =>
                      s.kind === "opening" &&
                      s.side === plan.side &&
                      sameOpening(s.signatures, plan.signatures),
              )
            : undefined;
    const study: Study = existing ?? {
        id: null,
        kind: plan.kind,
        title: plan.title,
        topic: request,
        lichessId: null,
        signatures: plan.signatures,
        side: plan.side,
        createdAt: null,
        updatedAt: null,
        chapterCount: 0,
    };
    if (!study.id) study.id = await training.studySave(study);
    const res = await sendChapters(token, study, checked, progress);
    if (plan.kind === "opening") await growOpeningStudies(token, progress).catch(() => 0);
    return { ...res, dropped };
}

/** Engine adapter for `checkSpec`. */
export function engineAnalyse(enginePath: string): Analyse {
    return async (fen) => {
        const lines = await training.analyse(enginePath, fen, CHECK_DEPTH, 1).catch(() => null);
        return lines?.[0] ?? null;
    };
}

/** Local Monday-based week key, e.g. "2026-11-30" for the week starting that Monday. */
export function weekKey(now: Date, weekStartDay = 1): string {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const back = (d.getDay() - weekStartDay + 7) % 7;
    d.setDate(d.getDate() - back);
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${d.getFullYear()}-${m}-${day}`;
}
