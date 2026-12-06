// Makes Coach's Lichess studies (builds 12-13): picks material, has Claude write the lesson text,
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
    EXPLORER_RATINGS,
    explorerPosition,
    importChapter,
    LichessAuthError,
    listChapters,
    wikibooksText,
    wikibooksUrl,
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
    uciToSan,
} from "./studyPgn";
import { buildOpeningLines, type OpeningLine } from "./openingLines";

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
        hint?: string;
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
            hint: c.hint?.trim() || s.hint,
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
        hint?: string;
        move_comments?: Record<string, string>;
        wrong?: { index: number; san: string; comment: string }[];
        outro?: string;
        sources?: Source[];
    }[];
};

type Source = { title?: string; url?: string };

function cleanSources(list: Source[] | undefined): { title: string; url: string }[] {
    return (list ?? [])
        .filter((x): x is { title?: string; url: string } => !!x?.url && /^https?:\/\//.test(x.url))
        .map((x) => ({ title: (x.title ?? "").trim() || x.url, url: x.url.trim() }));
}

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
        hint: c.hint,
        sources: cleanSources(c.sources),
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
    const items: PgnChapter[] = [];
    for (const spec of specs) {
        const b = buildChapterPgn(spec);
        if ("error" in b) failed.push(`${spec.name}: ${b.error}`);
        else items.push({ source: spec.source, name: spec.name, side: spec.side, pgn: b.pgn });
    }
    const res = await sendPgnChapters(token, study, items, progress);
    return { ...res, failed: [...failed, ...res.failed] };
}

export type PgnChapter = { source: string; name: string; side: Side; pgn: string };

/** Send ready PGN chapters (Interactive lesson unless `mode` says otherwise). */
export async function sendPgnChapters(
    token: string,
    study: Study,
    built: PgnChapter[],
    progress: Progress = () => {},
    mode: "gamebook" | "normal" = "gamebook",
): Promise<SendResult> {
    const failed: string[] = [];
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
    for (const [n, spec] of built.entries()) {
        progress(`Sending chapter ${n + 1} of ${built.length} to Lichess…`);
        let ref;
        try {
            ref = await importChapter(token, st.lichessId!, spec.pgn, {
                name: spec.name,
                orientation: spec.side,
                mode,
            });
        } catch (e) {
            if (e instanceof LichessAuthError) throw e;
            // The study may have been deleted on Lichess: make a new one once, then retry.
            if (n === 0 && !created && /\b404\b/.test(String(e))) {
                ({ study: st, created } = await ensureLichessStudy(token, {
                    ...st,
                    lichessId: null,
                }));
                ref = await importChapter(token, st.lichessId!, spec.pgn, {
                    name: spec.name,
                    orientation: spec.side,
                    mode,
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
            pgn: spec.pgn,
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

// ---------- opening studies from Lichess statistics ----------

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** Index of your first move in a line from the start position. */
function firstMineIndex(side: Side) {
    return side === "white" ? 0 : 1;
}

/** Chapter skeletons for opening lines; popular-but-worse moves become "wrong" branches. */
export function openingSpecs(lines: OpeningLine[], side: Side, stamp: string): ChapterSpec[] {
    return lines.map((l, n) => {
        const comments: Record<number, string> = {};
        return {
            source: `opening:${stamp}:${n + 1}`,
            name: `Line ${n + 1}: ${l.sans.slice(-4).join(" ")}`.slice(0, 60),
            side,
            fen: null,
            moves: l.sans,
            intro: `Played in about ${pct(l.weight)} of games at your level once the opening is on the board.`,
            comments,
            wrong: l.alternatives.map((a) => {
                const best = l.stats[a.index];
                return {
                    index: a.index,
                    san: a.move.san,
                    comment: `${a.move.san} is played in ${pct(a.move.share)} of games at your level but scores ${pct(a.move.score)} for you${best ? `, against ${pct(best.score)} for ${best.san}` : ""}.`,
                };
            }),
        };
    });
}

type LinesAnswer = {
    chapters?: {
        key: string;
        name?: string;
        intro?: string;
        hint?: string;
        move_comments?: Record<string, string>;
        wrong_comments?: Record<string, string>;
        outro?: string;
        sources?: Source[];
    }[];
};

/** Lichess analysis board with the explorer open, at a line's end position. */
export function explorerUrl(fen: string) {
    return `https://lichess.org/analysis/standard/${fen.replace(/ /g, "_")}#explorer`;
}

/** Merge Claude's words into opening chapters; always cite the explorer and any Wikibooks page used. */
export function mergeLines(
    specs: ChapterSpec[],
    answer: LinesAnswer,
    given: Record<string, { title: string; url: string }[]>,
): ChapterSpec[] {
    const byKey = new Map((answer.chapters ?? []).map((c) => [c.key, c]));
    return specs.map((s) => {
        const c = byKey.get(s.source);
        const first = firstMineIndex(s.side);
        const mine = (i: number) =>
            Number.isInteger(i) && i >= first && i < s.moves.length && (i - first) % 2 === 0;
        const comments: Record<number, string> = { ...s.comments };
        for (const [k, v] of Object.entries(c?.move_comments ?? {}))
            if (mine(Number(k)) && v) comments[Number(k)] = v;
        const wrongText = c?.wrong_comments ?? {};
        const own = cleanSources(c?.sources).filter(
            (x) => !(given[s.source] ?? []).some((g) => g.url === x.url),
        );
        return {
            ...s,
            name: c?.name?.trim() ? c.name.trim().slice(0, 60) : s.name,
            intro: c?.intro?.trim() ? `${c.intro.trim()} ${s.intro ?? ""}`.trim() : s.intro,
            hint: c?.hint?.trim() || s.hint,
            comments,
            wrong: s.wrong.map((w) =>
                wrongText[String(w.index)]?.trim()
                    ? { ...w, comment: `${wrongText[String(w.index)].trim()} ${w.comment}` }
                    : w,
            ),
            outro: c?.outro?.trim() || s.outro,
            sources: [...own.slice(0, 3), ...(given[s.source] ?? [])].slice(0, 5),
        };
    });
}

/** Opening study: lines from Lichess statistics, checked by Stockfish, words from Claude + sources. */
async function openingFromStats(
    token: string,
    side: Side,
    signature: { sans: string[]; ucis: string[] },
    analyse: Analyse,
    progress: Progress,
): Promise<{ specs: ChapterSpec[]; dropped: number }> {
    progress(
        `Reading Lichess games at your level (${EXPLORER_RATINGS[0]}-${EXPLORER_RATINGS.at(-1)! + 199})…`,
    );
    let calls = 0;
    const lines = await buildOpeningLines(
        async (ucis) => {
            calls++;
            if (calls % 5 === 0)
                progress(`Reading Lichess games at your level (${calls} positions)…`);
            try {
                return await explorerPosition(token, ucis);
            } catch (e) {
                if (e instanceof LichessAuthError) throw e;
                return null;
            }
        },
        side,
        signature,
        { maxLines: 8, extraPlies: 8, maxRequests: 40 },
    );
    if (lines.length === 0)
        throw new Error("Lichess's opening explorer had no games for that opening at your level.");

    const stamp = Date.now().toString(36);
    const skeletons = openingSpecs(lines, side, stamp);
    const checked: ChapterSpec[] = [];
    for (const [n, spec] of skeletons.entries()) {
        progress(`Checking line ${n + 1} of ${skeletons.length} with Stockfish…`);
        const ok = await checkSpec(spec, analyse, 2);
        if (ok) checked.push(ok);
    }
    if (checked.length === 0) return { specs: [], dropped: skeletons.length };

    // Wikibooks opening theory for the positions on the lines (shortest first, shared ones once).
    progress("Reading Wikibooks opening theory…");
    const prefixes = new Map<string, string[]>();
    for (const s of checked)
        for (let k = signature.sans.length; k <= s.moves.length; k++)
            prefixes.set(s.moves.slice(0, k).join(" "), s.moves.slice(0, k));
    const wiki = new Map<string, string>();
    for (const sans of [...prefixes.values()].sort((a, b) => a.length - b.length).slice(0, 16)) {
        const text = await wikibooksText(sans, 1200);
        if (text) wiki.set(sans.join(" "), text);
    }

    const given: Record<string, { title: string; url: string }[]> = {};
    const material = {
        side,
        opening_moves: signature.sans,
        level: `Lichess blitz/rapid/classical games rated ${EXPLORER_RATINGS.join(", ")}`,
        chapters: checked.map((s) => {
            const line = lines.find((l) => s.moves.every((m, i) => l.sans[i] === m))!;
            const pages = [...wiki.keys()]
                .filter((k) => s.moves.join(" ").startsWith(k))
                .map((k) => ({
                    moves: k.split(" ").length,
                    url: wikibooksUrl(k.split(" ")),
                    text: wiki.get(k)!,
                }));
            const end = playSanLine(INITIAL_FEN, s.moves)!.end;
            given[s.source] = [
                ...pages
                    .slice(-1)
                    .map((p) => ({ title: "Wikibooks Chess Opening Theory", url: p.url })),
                { title: "Lichess opening explorer", url: explorerUrl(end) },
            ];
            return {
                key: s.source,
                moves: s.moves,
                player_move_indexes: s.moves
                    .map((_, i) => i)
                    .filter((i) => (i - firstMineIndex(side)) % 2 === 0),
                share_of_games: pct(line.weight),
                stats: line.stats.slice(0, s.moves.length).map((m, i) =>
                    m
                        ? {
                              index: i,
                              san: m.san,
                              played: pct(m.share),
                              score_for_player: pct(m.score),
                              games: m.games,
                          }
                        : null,
                ),
                alternatives: s.wrong.map((w) => {
                    const alt = line.alternatives.find((a) => a.index === w.index)!;
                    return {
                        index: w.index,
                        san: w.san,
                        played: pct(alt.move.share),
                        score_for_player: pct(alt.move.score),
                    };
                }),
                wikibooks: pages,
            };
        }),
    };
    progress("Claude is reading sources and writing the lessons…");
    let answer: LinesAnswer = {};
    try {
        answer = JSON.parse(await training.studyWrite("lines", JSON.stringify(material)));
    } catch (e) {
        progress(`Claude couldn't write the text (${String(e)}); using the statistics instead.`);
    }
    return {
        specs: mergeLines(checked, answer, given),
        dropped: skeletons.length - checked.length,
    };
}

/**
 * What Claude sees when planning a study. The player's openings are left out unless asked for:
 * a general topic ("pawn strategy", "middlegame plans") should use classic positions from many
 * openings, not drift into the London. A request that names an opening still gets that opening.
 */
export async function createMaterial(request: string, useMyOpenings: boolean) {
    const material: Record<string, unknown> = {
        request,
        player: { rating: "about 750 rapid" },
        use_my_openings: useMyOpenings,
    };
    if (useMyOpenings) {
        const lines = await training.repLines().catch(() => []);
        material.player = {
            rating: "about 750 rapid",
            plays: "London System as White, Scandinavian (3...Qa5) as Black",
        };
        material.repertoire = lines.slice(0, 40).map((l) => ({ side: l.side, name: l.name }));
    }
    return material;
}

/** "Make me a lesson on…": openings from Lichess statistics, topics designed by Claude; Stockfish checks all. */
export async function requestStudy(
    token: string,
    request: string,
    analyse: Analyse,
    progress: Progress = () => {},
    options: { useMyOpenings?: boolean } = {},
): Promise<SendResult & { dropped: number }> {
    progress("Claude is planning the study…");
    const material = await createMaterial(request, options.useMyOpenings ?? false);
    const answer = JSON.parse(
        await training.studyWrite("create", JSON.stringify(material)),
    ) as CreateAnswer;
    const plan = parseCreateAnswer(answer, Date.now().toString(36));
    const sig = plan.kind === "opening" ? playSanLine(INITIAL_FEN, answer.signature ?? []) : null;

    let checked: ChapterSpec[] = [];
    let dropped = 0;
    if (plan.kind === "opening") {
        if (!sig || sig.sans.length < 2)
            throw new Error(
                "Couldn't work out the moves of that opening. Try naming it with a move or two.",
            );
        ({ specs: checked, dropped } = await openingFromStats(
            token,
            plan.side,
            { sans: sig.sans, ucis: sig.ucis },
            analyse,
            progress,
        ));
    } else {
        for (const [n, spec] of plan.specs.entries()) {
            progress(`Checking line ${n + 1} of ${plan.specs.length} with Stockfish…`);
            const ok = await checkSpec(spec, analyse, spec.fen ? 1 : 2);
            if (ok) checked.push(ok);
        }
        dropped = plan.specs.length - checked.length;
    }
    if (checked.length === 0) {
        throw new Error(
            "None of the lines passed the Stockfish check. Try asking a bit differently.",
        );
    }

    const study = await findOrNewStudy(plan, request);
    const res = await sendChapters(token, study, checked, progress);
    if (plan.kind === "opening") await growOpeningStudies(token, progress).catch(() => 0);
    return { ...res, dropped };
}

async function findOrNewStudy(
    plan: { kind: "opening" | "topic"; title: string; side: Side; signatures: string[] },
    topic: string | null,
): Promise<Study> {
    const all = await training.studies();
    const existing =
        plan.kind === "opening" && plan.signatures.length
            ? all.find(
                  (s) =>
                      s.kind === "opening" &&
                      s.side === plan.side &&
                      sameOpening(s.signatures, plan.signatures),
              )
            : plan.kind === "topic"
              ? all.find((s) => s.kind === "topic" && s.title === plan.title)
              : undefined;
    const study: Study = existing ?? {
        id: null,
        kind: plan.kind,
        title: plan.title,
        topic,
        lichessId: null,
        signatures: plan.signatures,
        side: plan.side,
        createdAt: null,
        updatedAt: null,
        chapterCount: 0,
    };
    if (!study.id) study.id = await training.studySave(study);
    return study;
}

/** "Send to Lichess" from the line editor: one repertoire line, checked by Stockfish. */
export async function sendRepLine(
    token: string,
    /** A repertoire line: UCI moves from the start, space separated. */
    line: { name: string; side: Side; moves: string },
    analyse: Analyse,
    progress: Progress = () => {},
): Promise<SendResult> {
    progress("Checking the line with Stockfish…");
    const ucis = line.moves.trim().split(/\s+/).filter(Boolean);
    const sans = uciToSan(INITIAL_FEN, ucis);
    const played = sans.length === ucis.length ? playSanLine(INITIAL_FEN, sans) : null;
    if (!played) throw new Error("That line has an illegal move.");
    const spec: ChapterSpec = {
        source: `rep:${line.side}:${played.ucis.join(" ")}`,
        name: line.name.slice(0, 60) || "Repertoire line",
        side: line.side,
        fen: null,
        moves: played.sans,
        intro: `Your repertoire line: ${line.name}. Play your moves.`,
        comments: {},
        wrong: [],
    };
    const checked = (await checkSpec(spec, analyse, 1)) ?? spec;
    const lost = checked.moves.length < spec.moves.length;
    const toSend = lost
        ? {
              ...checked,
              outro: `Stockfish stopped the line here: your next move in the repertoire (${spec.moves[checked.moves.length]}) loses ground.`,
          }
        : checked;
    const sigs = [played.ucis.slice(0, Math.min(6, played.ucis.length)).join(" ")];
    const all = await training.studies();
    const study =
        all.find(
            (s) => s.kind === "opening" && s.side === line.side && sameOpening(s.signatures, sigs),
        ) ??
        (await findOrNewStudy(
            { kind: "topic", title: "Coach: My repertoire", side: line.side, signatures: [] },
            "repertoire",
        ));
    return sendChapters(token, study, [toSend], progress);
}

// ---------- your own PGN (a book or course you own) ----------

/** Split a PGN file into games, with a chapter name and board side for each. */
export function splitPgn(text: string, fileName: string): PgnChapter[] {
    const games = text
        .replace(/\r\n?/g, "\n")
        .split(/\n\s*\n(?=\[)/)
        .map((g) => g.trim())
        .filter((g) => /\S/.test(g.replace(/^\[.*\]$/gm, "")));
    return games.map((pgn, n) => {
        const tag = (k: string) => pgn.match(new RegExp(`^\\[${k} "([^"]*)"\\]`, "m"))?.[1]?.trim();
        const white = tag("White");
        const black = tag("Black");
        const players =
            white && black && white !== "?" && black !== "?" ? `${white} - ${black}` : "";
        const name = tag("ChapterName") || tag("Event") || players || `${fileName} ${n + 1}`;
        const orientation = tag("Orientation");
        const fen = tag("FEN");
        const side: Side =
            orientation === "black" || (!orientation && fen?.split(" ")[1] === "b")
                ? "black"
                : "white";
        return {
            source: `pgn:${fileName}:${n + 1}`,
            name: name.slice(0, 60),
            side,
            pgn: `${pgn}\n`,
        };
    });
}

/** Make a private study from your own PGN file. */
export async function importPgnStudy(
    token: string,
    fileName: string,
    text: string,
    interactive: boolean,
    progress: Progress = () => {},
): Promise<SendResult & { total: number }> {
    const base = fileName.replace(/\.pgn$/i, "").trim() || "Imported";
    const all = splitPgn(text, base);
    if (all.length === 0) throw new Error("No games found in that file.");
    const chapters = all.slice(0, MAX_CHAPTERS);
    const study = await findOrNewStudy(
        { kind: "topic", title: `Coach: ${base}`.slice(0, 60), side: "white", signatures: [] },
        `pgn:${fileName}`,
    );
    const res = await sendPgnChapters(
        token,
        study,
        chapters,
        progress,
        interactive ? "gamebook" : "normal",
    );
    return { ...res, total: all.length };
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
