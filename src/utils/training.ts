// Typed wrappers for the Coach (training) Tauri commands + FSRS scheduling for mistake drills.
// Written against `invoke` directly so it doesn't depend on regenerated bindings.
import { invoke } from "@tauri-apps/api/core";
import { atomWithStorage } from "jotai/utils";
import { type Card, createEmptyCard, fsrs, generatorParameters, Rating } from "ts-fsrs";
import { nextSchedule, parseSchedule } from "@/components/coach/mistakeSchedule";

export const INGEST_PROGRESS_ID = "training_ingest";

export type Mistake = {
    id: number;
    gameId: string;
    ply: number;
    fenBefore: string;
    playerColor: "white" | "black";
    playedUci: string;
    playedSan: string;
    bestUci: string;
    bestSan: string;
    bestLine: string;
    refutationLine: string;
    evalBeforeCp: number;
    evalAfterCp: number;
    winBefore: number;
    winAfter: number;
    winDrop: number;
    severity: "inaccuracy" | "mistake" | "blunder";
    phase: "opening" | "middlegame" | "endgame";
    movedRole: string;
    clockSecs: number | null;
    timeSpentSecs: number | null;
    tags: string[];
    secondUci: string | null;
    secondCp: number | null;
    opponent: string;
    opening: string | null;
    timeControl: string | null;
    date: string | null;
    url: string | null;
};

export type Study = {
    id: number | null;
    kind: "mistakes" | "opening" | "topic" | string;
    title: string;
    topic: string | null;
    lichessId: string | null;
    /** Opening studies: UCI prefixes from the start that mark a game as this opening. */
    signatures: string[];
    side: "white" | "black" | null;
    createdAt: string | null;
    updatedAt: string | null;
    chapterCount: number;
};

export type StudyChapter = {
    id: number | null;
    studyId: number;
    source: string;
    name: string;
    pgn: string;
    lichessChapterId: string | null;
    createdAt: string | null;
};

export type CountRow = { key: string; count: number };
export type MonthlyRate = { month: string; games: number; mistakesPerGame: number };

export type TrainingStats = {
    games: number;
    mistakes: number;
    blunders: number;
    mistakesPerGame: number;
    byTag: CountRow[];
    byPhase: CountRow[];
    byOpening: CountRow[];
    byTimeControl: CountRow[];
    byPiece: CountRow[];
    monthlyRate: MonthlyRate[];
    cardsDue: number;
    cardsTotal: number;
    /** Drills you have solved enough times to leave the rotation. */
    cardsRetired: number;
};

export type Weakness = {
    title: string;
    evidence: string;
    ruleOfThumb: string;
    mistakeIds: number[];
    drillTags: string[];
    puzzleThemes: string[];
    priority: number;
};

export type TodayCounts = {
    date: string;
    drillsReviewed: number;
    warmupPuzzles: number;
    focusPuzzles: number;
    maiaGames: number;
    openingReviews: number;
    lessonsDone?: number;
    gamesAnalyzed: number;
    marks: string[];
    insightToday: boolean;
    latestInsightDate: string | null;
};

export type LessonProgress = {
    lessonId: string;
    /** 0 started, 1 learned, 2 solid, 3 strong, 4 mastered. */
    stage: number;
    /** Local date of the next check. */
    due: string | null;
    best: number;
    last: number;
    runs: number;
    /** Step to continue from when the lesson was left half-way. */
    step: number;
    updatedAt?: string | null;
};

export type GameScore = { game: string; score: number; total: number };
export type GameBest = {
    game: string;
    best: number;
    rounds: number;
    last: number;
    /** Percent right over the last 30 days. */
    accuracy: number;
    lastDate: string | null;
};

export type GameSummary = {
    id: string;
    color: "white" | "black";
    white: string;
    black: string;
    whiteElo: number | null;
    blackElo: number | null;
    result: string;
    date: string | null;
    timeControl: string | null;
    opening: string | null;
    eco: string | null;
    url: string | null;
    plies: number;
    mistakes: number;
    blunders: number;
    /** Your accuracy, once reviewed. */
    accuracy: number | null;
};

export type ReviewGrade =
    | "brilliant"
    | "great"
    | "best"
    | "excellent"
    | "good"
    | "forced"
    | "inaccuracy"
    | "miss"
    | "mistake"
    | "blunder";

export type ReviewMove = {
    ply: number;
    color: "white" | "black";
    uci: string;
    san: string;
    fenBefore: string;
    /** After the move, White's point of view. */
    cp: number;
    mate: number | null;
    /** The mover's winning chances, in percent. */
    winBefore: number;
    winAfter: number;
    grade: ReviewGrade;
    phase: string;
    bestUci: string;
    bestSan: string;
    bestLine: string[];
    bestLineUci: string[];
    replyLine: string[];
    replyLineUci: string[];
    idea: string[];
    why: string[];
};

export type GameReview = {
    gameId: string;
    startFen: string | null;
    depth: number;
    whiteAccuracy: number;
    blackAccuracy: number;
    moves: ReviewMove[];
};

export const REVIEW_PROGRESS_ID = "training_review";

export type AskTurn = { question: string; answer: string };
export type AskRequest = {
    enginePath: string;
    fen: string;
    side: "white" | "black";
    playedUci: string | null;
    movesBefore: string[];
    question: string;
    history: AskTurn[];
};

export type RepLine = {
    id: number | null;
    side: "white" | "black";
    name: string;
    /** UCI moves from the standard start, space separated. */
    moves: string;
    source: "starter" | "mine" | "game";
};
export type RepCard = { side: "white" | "black"; posKey: string; cardJson: string; due: string };
export type RepGame = {
    gameId: string;
    color: "white" | "black";
    movesUci: string;
    date: string | null;
    opponent: string | null;
    url: string | null;
};

export type EndgameAttempt = { drillId: string; success: boolean; clean: boolean; moves: number };
export type EndgameStat = {
    drillId: string;
    attempts: number;
    successes: number;
    cleanDays: number;
    lastDate: string | null;
};

export type DayActivity = {
    date: string;
    lessonComplete: boolean;
    drills: number;
    puzzles: number;
    games: number;
};

export type Insight = {
    id: number;
    createdAt: string;
    mistakesAnalyzed: number;
    summary: string;
    weaknesses: Weakness[];
    strengths: string[];
    plan: string[];
    progressNote: string;
};

export type DrillLine = { cp: number; mate: number | null; pvUci: string[]; pvSan: string[] };

export type MistakeContext = {
    prevFen: string | null;
    prevMoveUci: string | null;
    prevMoveSan: string | null;
    gameContinuationUci: string[];
    gameContinuationSan: string[];
    startFen: string | null;
    allMovesSan: string[];
};

export type CoachPuzzle = {
    id: number;
    fen: string;
    /** moves[0] is the opponent's setup move; you play moves[1], moves[3], ... */
    moves: string[];
    rating: number;
    themes: string[];
};

export type PuzzleAttempt = {
    puzzleId: number;
    rating: number;
    themes: string[];
    weakness: string | null;
    solved: boolean;
    hints: number;
    seconds: number;
};

export type ThemeStat = {
    theme: string;
    attempts: number;
    solved: number;
    recentAttempts: number;
    recentSolved: number;
};

export type PuzzleProfile = {
    rating: number;
    attempts: number;
    solved: number;
    themeStats: ThemeStat[];
};

export type MaiaStatus = { installed: boolean; folder: string; model: string };

export type MaiaGameRecord = {
    gameId: string;
    color: "white" | "black";
    elo: number;
    result: "win" | "loss" | "draw";
    plies: number;
    opening: string | null;
    hints: number;
    takebacks: number;
    timeControl: string | null;
    pgn: string;
};

export type MaiaSummary = {
    games: number;
    wins: number;
    draws: number;
    losses: number;
    suggestedElo: number;
    byLevel: { elo: number; games: number; wins: number; draws: number; losses: number }[];
    openings: { name: string; color: string; games: number; score: number }[];
    recent: {
        date: string;
        color: string;
        elo: number;
        result: string;
        opening: string | null;
        gameId: string;
    }[];
};

export const MAIA_INSTALL_PROGRESS_ID = "maia_install";

export type DrillCard = { mistake: Mistake; cardJson: string | null; focus: boolean };

export type IngestOptions = {
    enginePath: string;
    player: string;
    depth: number;
    threads: number;
    hashMb: number;
    maxGames: number | null;
    minPlies: number;
};

export type IngestSummary = {
    gamesSeen: number;
    gamesAnalyzed: number;
    gamesSkipped: number;
    mistakesFound: number;
    cancelled: boolean;
    insightRefreshed: boolean;
};

export type CoachProvider = "claudeCode" | "api";

export type CoachSettingsView = {
    provider: CoachProvider;
    hasApiKey: boolean;
    model: string;
    claudePath: string | null;
    detectedClaudePath: string | null;
    explainModel: string;
    insightModel: string;
    autoInsightEvery: number;
    usage7d: { calls: number; inputTokens: number; outputTokens: number };
};

export type CoachSettingsUpdate = {
    provider: CoachProvider;
    /** null keeps the saved key, "" removes it */
    apiKey: string | null;
    model: string;
    claudePath: string | null;
    explainModel: string;
    insightModel: string;
    autoInsightEvery: number;
};

export type MistakeFilter = {
    tag?: string | null;
    phase?: string | null;
    severity?: string | null;
    limit?: number | null;
};

export const training = {
    ingest: (pgnPath: string, options: IngestOptions) =>
        invoke<IngestSummary>("training_ingest", { pgnPath, options }),
    cancelIngest: () => invoke<void>("cancel_analysis", { id: INGEST_PROGRESS_ID }),
    stats: () => invoke<TrainingStats>("training_stats"),
    mistakes: (filter: MistakeFilter = {}) => invoke<Mistake[]>("training_mistakes", { filter }),
    analyse: (enginePath: string, fen: string, depth = 14, multipv = 1) =>
        invoke<DrillLine[]>("training_analyse", { enginePath, fen, depth, multipv }),
    mistakeContext: (mistakeId: number) =>
        invoke<MistakeContext>("training_mistake_context", { mistakeId }),
    themedPuzzles: (
        file: string,
        themes: string[],
        minRating: number,
        maxRating: number,
        count = 10,
    ) =>
        invoke<CoachPuzzle[]>("training_themed_puzzles", {
            file,
            themes,
            minRating,
            maxRating,
            count,
        }),
    recordPuzzle: (attempt: PuzzleAttempt) =>
        invoke<PuzzleProfile>("training_record_puzzle", { attempt }),
    puzzleProfile: () => invoke<PuzzleProfile>("training_puzzle_profile"),
    maiaStatus: () => invoke<MaiaStatus>("training_maia_status"),
    maiaInstall: () => invoke<MaiaStatus>("training_maia_install"),
    maiaUninstall: () => invoke<MaiaStatus>("training_maia_uninstall"),
    maiaMove: (startFen: string, moves: string[], elo: number) =>
        invoke<string | null>("training_maia_move", { startFen, moves, elo }),
    maiaRecordGame: (game: MaiaGameRecord) => invoke<string>("training_maia_record_game", { game }),
    maiaSummary: () => invoke<MaiaSummary>("training_maia_summary"),
    today: (tzOffsetMinutes: number) => invoke<TodayCounts>("training_today", { tzOffsetMinutes }),
    history: (days: number, tzOffsetMinutes: number) =>
        invoke<DayActivity[]>("training_history", { days, tzOffsetMinutes }),
    setMark: (date: string, mark: string, on: boolean) =>
        invoke<void>("training_set_mark", { date, mark, on }),
    repLines: () => invoke<RepLine[]>("training_rep_lines"),
    repSaveLine: (line: RepLine) => invoke<number>("training_rep_save_line", { line }),
    repDeleteLine: (id: number) => invoke<void>("training_rep_delete_line", { id }),
    repCards: () => invoke<RepCard[]>("training_rep_cards"),
    /** `review`: null = just reschedule; true/false = a review (lapse or not) for today's count. */
    repSaveCard: (card: RepCard, review: boolean | null) =>
        invoke<void>("training_rep_save_card", { card, review }),
    repGames: (limit = 60) => invoke<RepGame[]>("training_rep_games", { limit }),
    endgameRecord: (attempt: EndgameAttempt, tzOffsetMinutes: number) =>
        invoke<EndgameStat[]>("training_endgame_record", { attempt, tzOffsetMinutes }),
    endgameStats: (tzOffsetMinutes: number) =>
        invoke<EndgameStat[]>("training_endgame_stats", { tzOffsetMinutes }),
    lookbackMistake: (tzOffsetMinutes: number) =>
        invoke<Mistake | null>("training_lookback_mistake", { tzOffsetMinutes }),
    games: (query = "", limit = 50, offset = 0) =>
        invoke<GameSummary[]>("training_games", { query, limit, offset }),
    review: (gameId: string, enginePath: string, depth: number, refresh = false) =>
        invoke<GameReview | null>("training_review", { gameId, enginePath, depth, refresh }),
    cancelReview: () => invoke<void>("cancel_analysis", { id: REVIEW_PROGRESS_ID }),
    ask: (request: AskRequest) => invoke<string>("training_ask", { request }),
    lessons: () => invoke<LessonProgress[]>("training_lessons"),
    saveLesson: (progress: LessonProgress, finished: boolean) =>
        invoke<void>("training_save_lesson", { progress, finished }),
    recordScore: (score: GameScore) => invoke<void>("training_record_score", { score }),
    gameBests: () => invoke<GameBest[]>("training_game_bests"),
    mistake: (id: number) => invoke<Mistake | null>("training_mistake", { id }),
    drillQueue: (limit = 20, newLimit = 10) =>
        invoke<DrillCard[]>("training_drill_queue", { limit, newLimit }),
    saveCard: (
        mistakeId: number,
        cardJson: string,
        dueIso: string,
        lapse: boolean,
        retired = false,
        solveDays = 0,
    ) =>
        invoke<void>("training_save_card", {
            mistakeId,
            cardJson,
            dueIso,
            lapse,
            retired,
            solveDays,
        }),
    facts: (mistakeId: number) => invoke<string[]>("training_facts", { mistakeId }),
    explain: (mistakeId: number, refresh = false) =>
        invoke<string>("training_explain", { mistakeId, refresh }),
    runInsights: () => invoke<Insight | null>("training_run_insights"),
    latestInsight: () => invoke<Insight | null>("training_latest_insight"),
    getSettings: () => invoke<CoachSettingsView>("training_get_settings"),
    setSettings: (update: CoachSettingsUpdate) => invoke<void>("training_set_settings", { update }),
    studyWrite: (mode: "explain" | "create" | "lines", materialJson: string) =>
        invoke<string>("training_study_write", { mode, materialJson }),
    studies: () => invoke<Study[]>("training_studies"),
    studySave: (study: Study) => invoke<number>("training_study_save", { study }),
    studyDelete: (id: number) => invoke<void>("training_study_delete", { id }),
    studyChapters: (studyId: number) =>
        invoke<StudyChapter[]>("training_study_chapters", { studyId }),
    studySaveChapter: (chapter: StudyChapter) =>
        invoke<number>("training_study_save_chapter", { chapter }),
    studyDeleteChapter: (id: number) => invoke<void>("training_study_delete_chapter", { id }),
    studyCandidates: (gameIds: string[], phase: string | null, limit: number) =>
        invoke<Mistake[]>("training_study_candidates", { gameIds, phase, limit }),
    /** [id, your colour, start FEN, UCI moves] */
    studyGames: (limit: number) =>
        invoke<[string, string, string | null, string][]>("training_study_games", { limit }),
    retiredMistakes: () => invoke<number[]>("training_retired_mistakes"),
    tagGlossary: () => invoke<[string, string][]>("training_tag_glossary"),
};

/** Where/how batch analysis runs. Persisted in localStorage. */
export const coachIngestSettingsAtom = atomWithStorage("coach-ingest-settings", {
    engineId: "",
    depth: 14,
    threads: 2,
    hashMb: 128,
    maxGames: 50 as number | null,
    /** Analyse automatically right after "Download games" on the accounts page. */
    autoAnalyze: true,
});

export const TAG_LABELS: Record<string, string> = {
    hung_piece: "Hung a piece",
    moved_piece_en_prise: "Moved piece en prise",
    ignored_threat: "Ignored a threat",
    removed_defender: "Removed a defender",
    allowed_fork: "Allowed a fork",
    allowed_mate: "Allowed mate",
    allowed_king_attack: "Allowed a king attack",
    missed_mate: "Missed mate",
    missed_fork: "Missed a fork",
    missed_free_piece: "Missed a free piece",
    lost_material: "Lost material",
    missed_material: "Missed winning material",
    positional: "Positional",
    was_winning: "While winning",
    was_losing: "While losing",
    time_pressure: "Time pressure",
    rushed: "Rushed (≤3s)",
};

export const tagLabel = (t: string) => TAG_LABELS[t] ?? t;

/** Hint shown at step 2 of the hint ladder, based on the verified tags. */
export function tagHint(tags: string[]): string {
    if (tags.includes("missed_mate")) return "There's a forced mate. Start with checks.";
    if (tags.includes("missed_fork")) return "One piece can attack two targets at once.";
    if (tags.includes("missed_free_piece"))
        return "Something of theirs is loose. Count attackers and defenders.";
    if (tags.includes("ignored_threat")) return "What is your opponent threatening right now?";
    if (tags.includes("allowed_mate")) return "Check your king's safety before anything else.";
    if (tags.includes("allowed_fork")) return "Make sure your pieces can't be hit two at a time.";
    if (tags.includes("hung_piece") || tags.includes("moved_piece_en_prise"))
        return "Before moving, ask: what can they capture after this?";
    if (tags.includes("missed_material")) return "There's a way to win material here.";
    return "Find the most purposeful move: improve your worst piece or fix a weakness.";
}

// ---------- FSRS (same library + parameters style as the repertoire trainer) ----------

const scheduler = fsrs(generatorParameters({ enable_fuzz: true }));

export function reviveCard(json: string | null): Card {
    if (!json) return createEmptyCard();
    const raw = JSON.parse(json);
    return {
        ...raw,
        due: new Date(raw.due),
        last_review: raw.last_review ? new Date(raw.last_review) : undefined,
    } as Card;
}

/** Next schedule for a card after a review. */
export function scheduleCard(
    json: string | null,
    rating: "good" | "hard" | "again",
    now = new Date(),
): Card {
    const r = rating === "good" ? Rating.Good : rating === "hard" ? Rating.Hard : Rating.Again;
    return scheduler.repeat(reviveCard(json), now)[r].card;
}

/** Grade a drill attempt and persist the new schedule (see components/coach/mistakeSchedule.ts). */
export async function gradeDrill(
    drill: DrillCard,
    result: "correct" | "correct_with_hint" | "wrong",
    now = new Date(),
): Promise<Date> {
    const { schedule, counted, lapse } = nextSchedule(parseSchedule(drill.cardJson), result, now);
    if (counted) {
        await training.saveCard(
            drill.mistake.id,
            JSON.stringify(schedule),
            schedule.due,
            lapse,
            schedule.retired,
            schedule.solves,
        );
    }
    return new Date(schedule.due);
}

export function formatEval(cp: number): string {
    if (Math.abs(cp) >= 1000) return cp > 0 ? "winning" : "lost";
    const v = cp / 100;
    return `${v > 0 ? "+" : ""}${v.toFixed(1)}`;
}

/** Most informative pattern first; used to show one plain label per mistake. */
const LABEL_PRIORITY: [string, string][] = [
    ["missed_mate", "Missed a mate"],
    ["allowed_mate", "Allowed mate"],
    ["moved_piece_en_prise", "Moved a piece where it could be taken"],
    ["ignored_threat", "Missed their threat"],
    ["removed_defender", "Took away a defender"],
    ["hung_piece", "Left a piece loose"],
    ["allowed_fork", "Allowed a fork"],
    ["missed_fork", "Missed a fork"],
    ["missed_free_piece", "Missed a free piece"],
    ["allowed_king_attack", "Walked into an attack"],
    ["lost_material", "Lost material"],
    ["missed_material", "Missed winning material"],
    ["positional", "Positional slip"],
];

/** One plain-language label for a mistake (instead of a row of tags). */
export function primaryLabel(tags: string[]): string {
    for (const [tag, label] of LABEL_PRIORITY) if (tags.includes(tag)) return label;
    return "Mistake";
}

/** Short context like "while winning · 2s on the move" (or null). */
export function mistakeContextLine(tags: string[], secs: number | null): string | null {
    const bits: string[] = [];
    if (tags.includes("was_winning")) bits.push("while winning");
    if (tags.includes("was_losing")) bits.push("while losing");
    if (tags.includes("time_pressure")) bits.push("short on time");
    if (tags.includes("rushed") || (secs != null && secs <= 3))
        bits.push(`${Math.round(secs ?? 0)}s on the move`);
    return bits.length ? bits.join(" · ") : null;
}

export const PLAIN_LABELS: Record<string, string> = Object.fromEntries(LABEL_PRIORITY);
