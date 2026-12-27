// The phone's answer to the desktop app's Rust commands (src-tauri/src/training/store.rs).
// Only what works without your games: lessons, puzzles, openings, endgames and practice games.
import type {
    CoachPuzzle,
    DayActivity,
    EndgameAttempt,
    EndgameStat,
    GameBest,
    GameScore,
    LessonProgress,
    MaiaStatus,
    MaiaSummary,
    PuzzleAttempt,
    PuzzleProfile,
    RepCard,
    RepLine,
    ThemeStat,
    TodayCounts,
    TrainingStats,
} from "@/utils/training";
import puzzlesUrl from "./data/puzzles.json?url";
import { analyse } from "./engine";
import { askCoach } from "./library/claude";
import { type LogEntry, type LogKind, type Row, type Store, store as phoneStore } from "./store";

/** Where your puzzle rating starts: about 200 above a club player's first rapid rating. */
const START_RATING = 1000;
const DAY_MS = 86_400_000;

type PuzzleFile = {
    themes: string[];
    /** Lichess id, FEN, moves, rating, theme numbers. */
    puzzles: [string, string, string, number, number[]][];
};

/** Lichess ids are five letters and digits; Coach counts puzzles by number. */
export function puzzleNumber(id: string): number {
    const digits = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
    return [...id].reduce((n, c) => n * 62 + digits.indexOf(c), 0);
}

let puzzleCache: Promise<CoachPuzzle[]> | null = null;
function loadPuzzles(): Promise<CoachPuzzle[]> {
    puzzleCache ??= fetch(puzzlesUrl)
        .then((r) => {
            if (!r.ok) throw new Error("Couldn't load the puzzles.");
            return r.json() as Promise<PuzzleFile>;
        })
        .then(({ themes, puzzles }) =>
            puzzles.map(([id, fen, moves, rating, t]) => ({
                id: puzzleNumber(id),
                fen,
                moves: moves.split(" "),
                rating,
                themes: t.map((k) => themes[k]),
            })),
        );
    // A failed download may work next time.
    puzzleCache.catch(() => {
        puzzleCache = null;
    });
    return puzzleCache;
}

const localDate = (at: string | number, tz: number) =>
    new Date(new Date(at).getTime() + tz * 60_000).toISOString().slice(0, 10);

export function createBackend(
    store: Store,
    puzzles: () => Promise<CoachPuzzle[]> = loadPuzzles,
    now: () => Date = () => new Date(),
) {
    const attempts = () => store.logged<PuzzleAttempt>("puzzle");
    const today = (tz: number) => localDate(now().getTime(), tz);
    const marks = (date: string) =>
        store
            .rows<{ date: string; mark: string }>("marks")
            .filter((m) => m.date === date)
            .map((m) => m.mark)
            .sort();
    const on = <T>(list: LogEntry<T>[], date: string, tz: number) =>
        list.filter((e) => localDate(e.at, tz) === date);
    const log = (kind: LogKind, entry: object) => store.log(kind, entry as Row, now());

    function puzzleProfile(): PuzzleProfile {
        let rating = START_RATING;
        const all = attempts();
        const stats = new Map<string, ThemeStat>();
        const recentFrom = now().getTime() - 7 * DAY_MS;
        all.forEach((a, i) => {
            const expected = 1 / (1 + 10 ** ((a.rating - rating) / 400));
            rating += (i < 20 ? 40 : 24) * (Number(a.solved) - expected);
            const recent = Date.parse(a.at) >= recentFrom;
            for (const theme of a.themes) {
                const s = stats.get(theme) ?? {
                    theme,
                    attempts: 0,
                    solved: 0,
                    recentAttempts: 0,
                    recentSolved: 0,
                };
                s.attempts++;
                s.solved += Number(a.solved);
                s.recentAttempts += Number(recent);
                s.recentSolved += Number(recent && a.solved);
                stats.set(theme, s);
            }
        });
        return {
            rating: Math.round(rating),
            attempts: all.length,
            solved: all.filter((a) => a.solved).length,
            themeStats: [...stats.values()].sort((a, b) => b.attempts - a.attempts),
        };
    }

    function endgameStats(tz: number): EndgameStat[] {
        const by = new Map<string, LogEntry<EndgameAttempt>[]>();
        for (const a of store.logged<EndgameAttempt>("endgame"))
            by.set(a.drillId, [...(by.get(a.drillId) ?? []), a]);
        return [...by].map(([drillId, list]) => ({
            drillId,
            attempts: list.length,
            successes: list.filter((a) => a.success).length,
            cleanDays: new Set(
                list.filter((a) => a.success && a.clean).map((a) => localDate(a.at, tz)),
            ).size,
            lastDate: localDate(list[list.length - 1].at, tz),
        }));
    }

    const commands: Record<string, (args: any) => unknown> = {
        training_analyse: ({ fen, depth, multipv }) => analyse(fen, depth, multipv),
        training_ask: ({ request }) => askCoach(request),

        // Lessons
        training_lessons: () =>
            store
                .rows<LessonProgress>("lessons")
                .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "")),
        async training_save_lesson({
            progress,
            finished,
        }: {
            progress: LessonProgress;
            finished: boolean;
        }) {
            await store.put("lessons", progress.lessonId, {
                ...progress,
                updatedAt: now().toISOString(),
            });
            if (finished)
                await log("lesson", { lessonId: progress.lessonId, score: progress.last });
        },

        // Today
        training_today({ tzOffsetMinutes: tz }): TodayCounts {
            const date = today(tz);
            const solved = on(attempts(), date, tz);
            const warmup = solved.filter((a) => a.weakness === "Warm-up").length;
            return {
                date,
                drillsReviewed: 0,
                warmupPuzzles: warmup,
                focusPuzzles: solved.length - warmup,
                maiaGames: 0,
                openingReviews: on(store.logged("opening"), date, tz).length,
                lessonsDone: on(store.logged("lesson"), date, tz).length,
                gamesAnalyzed: 0,
                marks: marks(date),
                insightToday: false,
                latestInsightDate: null,
            };
        },
        training_history({ days, tzOffsetMinutes: tz }): DayActivity[] {
            const solved = new Map<string, number>();
            for (const a of attempts()) {
                const d = localDate(a.at, tz);
                solved.set(d, (solved.get(d) ?? 0) + 1);
            }
            const end = Date.parse(`${today(tz)}T12:00:00Z`);
            return Array.from({ length: days }, (_, i) => {
                const date = new Date(end - (days - 1 - i) * DAY_MS).toISOString().slice(0, 10);
                return {
                    date,
                    lessonComplete: marks(date).includes("lesson_complete"),
                    drills: 0,
                    puzzles: solved.get(date) ?? 0,
                    games: 0,
                };
            });
        },
        training_set_mark: ({ date, mark, on }) =>
            store.put("marks", `${date}_${mark}`, on ? { date, mark } : null),

        // Puzzles
        async training_themed_puzzles({ themes, minRating, maxRating, count }) {
            const seen = new Set(attempts().map((a) => a.puzzleId));
            const wanted = new Set<string>(themes);
            const fits = (await puzzles()).filter(
                (p) =>
                    p.rating >= minRating &&
                    p.rating <= maxRating &&
                    !seen.has(p.id) &&
                    (wanted.size === 0 || p.themes.some((t) => wanted.has(t))),
            );
            const picked: CoachPuzzle[] = [];
            while (picked.length < count && fits.length > 0)
                picked.push(...fits.splice(Math.floor(Math.random() * fits.length), 1));
            return picked;
        },
        async training_record_puzzle({ attempt }: { attempt: PuzzleAttempt }) {
            await log("puzzle", attempt);
            return puzzleProfile();
        },
        training_puzzle_profile: puzzleProfile,

        // Openings
        training_rep_lines: () =>
            store
                .rows<RepLine>("lines")
                .sort((a, b) => b.side.localeCompare(a.side) || a.id! - b.id!),
        async training_rep_save_line({ line }: { line: RepLine }) {
            const last = Math.max(0, ...store.rows<RepLine>("lines").map((l) => l.id!));
            // From the clock, so that lines added on two devices don't get the same number.
            const id = line.id ?? Math.max(now().getTime(), last + 1);
            await store.put("lines", String(id), { ...line, id });
            return id;
        },
        training_rep_delete_line: ({ id }) => store.put("lines", String(id), null),
        training_rep_cards: () => store.rows<RepCard>("cards"),
        async training_rep_save_card({ card, review }: { card: RepCard; review: boolean | null }) {
            await store.put("cards", `${card.side}_${card.posKey}`, { ...card });
            if (review !== null)
                await log("opening", { side: card.side, posKey: card.posKey, lapse: review });
        },

        // Endgames and practice games
        async training_endgame_record({ attempt, tzOffsetMinutes }) {
            await log("endgame", attempt);
            return endgameStats(tzOffsetMinutes);
        },
        training_endgame_stats: ({ tzOffsetMinutes }) => endgameStats(tzOffsetMinutes),
        training_record_score: ({ score }: { score: GameScore }) => log("round", score),
        training_game_bests(): GameBest[] {
            const by = new Map<string, LogEntry<GameScore>[]>();
            for (const s of store.logged<GameScore>("round"))
                by.set(s.game, [...(by.get(s.game) ?? []), s]);
            const from = now().getTime() - 30 * DAY_MS;
            return [...by].map(([game, list]) => {
                const recent = list.filter((s) => Date.parse(s.at) >= from);
                const total = recent.reduce((n, s) => n + s.total, 0);
                const right = recent.reduce((n, s) => n + Math.min(s.score, s.total), 0);
                const last = list[list.length - 1];
                return {
                    game,
                    best: Math.max(...list.map((s) => s.score)),
                    rounds: list.length,
                    last: last.score,
                    accuracy: total ? Math.floor((100 * right) / total) : 0,
                    lastDate: last.at.slice(0, 10),
                };
            });
        },

        // Your games stay on the computer for now.
        training_stats: (): TrainingStats => ({
            games: 0,
            mistakes: 0,
            blunders: 0,
            mistakesPerGame: 0,
            byTag: [],
            byPhase: [],
            byOpening: [],
            byTimeControl: [],
            byPiece: [],
            monthlyRate: [],
            cardsDue: 0,
            cardsTotal: 0,
            cardsRetired: 0,
        }),
        training_maia_status: (): MaiaStatus => ({ installed: false, folder: "", model: "" }),
        training_maia_summary: (): MaiaSummary => ({
            games: 0,
            wins: 0,
            draws: 0,
            losses: 0,
            suggestedElo: 1100,
            byLevel: [],
            openings: [],
            recent: [],
        }),
        training_latest_insight: () => null,
        training_lookback_mistake: () => null,
        training_mistake: () => null,
        training_mistakes: () => [],
        training_drill_queue: () => [],
        training_retired_mistakes: () => [],
        training_rep_games: () => [],
        training_games: () => [],
        training_studies: () => [],

        get_puzzle_db_info: ({ file }) => ({
            title: "Lichess puzzles",
            description: "",
            puzzleCount: 0,
            storageSize: 0,
            path: file,
        }),
    };

    return async (command: string, args: unknown = {}): Promise<unknown> => {
        const run = commands[command];
        if (!run) throw new Error(`Not on the phone yet: ${command}`);
        return run(args);
    };
}

export const invokeOnPhone = createBackend(phoneStore);
