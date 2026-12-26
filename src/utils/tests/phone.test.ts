import { describe, expect, it } from "vitest";
import { createBackend, puzzleNumber } from "@/phone/backend";
import { parseInfo } from "@/phone/engine";
import { type Local, type Remote, type Row, Store } from "@/phone/store";
import type {
    CoachPuzzle,
    EndgameStat,
    PuzzleProfile,
    RepLine,
    TodayCounts,
} from "@/utils/training";

type Rows = Record<string, Row>;

function memory(): Local & { docs: Map<string, Rows> } {
    const docs = new Map<string, Rows>();
    return {
        docs,
        load: async () => structuredClone([...docs]),
        save: async (d, rows) => void docs.set(d, structuredClone(rows)),
    };
}

/** An account copy that behaves like Claude's storage: `update` merges and needs the document. */
function account(docs = new Map<string, Rows>()) {
    let down = false;
    const listeners: Parameters<Remote["onSnapshot"]>[0][] = [];
    const snapshot = () => ({
        docs: [...docs].map(([id, rows]) => ({ id, data: () => ({ rows }) })),
        metadata: { fromCache: false },
    });
    const remote: Remote = {
        onSnapshot(next) {
            listeners.push(next);
            queueMicrotask(() => next(snapshot()));
            return () => {};
        },
        doc: (id) => ({
            async set({ rows }) {
                if (down) throw new Error("down");
                docs.set(id, structuredClone(rows));
            },
            async update({ rows }) {
                if (down) throw new Error("down");
                if (!docs.has(id)) throw new Error("missing");
                docs.set(id, { ...docs.get(id), ...structuredClone(rows) });
            },
        }),
    };
    return {
        docs,
        remote,
        setDown: (d: boolean) => (down = d),
        push: () => listeners.forEach((l) => l(snapshot())),
    };
}
const settle = () => new Promise((r) => setTimeout(r, 5));

describe("phone store", () => {
    it("keeps progress on the phone between visits", async () => {
        const local = memory();
        const a = new Store(local);
        await a.open();
        await a.put("lessons", "one", { stage: 1 });
        const b = new Store(local);
        await b.open();
        expect(b.rows("lessons")).toEqual([{ stage: 1 }]);
    });

    it("sends earlier training to the account and merges two devices row by row", async () => {
        const acc = account();
        const phone = new Store(memory());
        await phone.put("lessons", "one", { stage: 1 });
        await phone.connect(acc.remote);
        await settle();
        expect(phone.state).toBe("account");

        const tablet = new Store(memory());
        await tablet.connect(acc.remote);
        await tablet.put("lessons", "two", { stage: 2 });
        await settle();
        acc.push();
        expect(phone.rows("lessons")).toHaveLength(2);
        expect(Object.keys(acc.docs.get("lessons")!)).toEqual(["one", "two"]);
    });

    it("keeps what it could not send, also after a restart, and doesn't let old data win", async () => {
        const acc = account(new Map([["lessons", { one: { stage: 1 } }]]));
        const local = memory();
        const a = new Store(local);
        await a.connect(acc.remote);
        await settle();
        acc.setDown(true);
        await a.put("lessons", "one", { stage: 2 });
        await settle();
        expect(a.state).toBe("phone");

        acc.setDown(false);
        const b = new Store(local);
        await b.open();
        await b.connect(acc.remote);
        await settle();
        expect(b.rows("lessons")).toEqual([{ stage: 2 }]);
        expect(acc.docs.get("lessons")).toEqual({ one: { stage: 2 } });
    });

    it("a deleted row stays deleted on the other device", async () => {
        const acc = account();
        const a = new Store(memory());
        const b = new Store(memory());
        await a.connect(acc.remote);
        await a.put("lines", "1", { name: "x" });
        await settle();
        await b.connect(acc.remote);
        await a.put("lines", "1", null);
        await settle();
        acc.push();
        expect(b.rows("lines")).toEqual([]);
    });
});

describe("phone backend", () => {
    const at = { now: new Date("2026-12-26T23:30:00Z") };
    const puzzles: CoachPuzzle[] = [900, 1000, 1100, 1500].map((rating, i) => ({
        id: i,
        fen: "",
        moves: [],
        rating,
        themes: i % 2 ? ["fork"] : ["pin"],
    }));
    const make = () =>
        createBackend(
            new Store(memory()),
            async () => puzzles,
            () => at.now,
        );
    const attempt = (over: object) => ({
        attempt: {
            puzzleId: 1,
            rating: 1000,
            themes: ["fork"],
            weakness: "Warm-up",
            solved: true,
            hints: 0,
            seconds: 3,
            ...over,
        },
    });

    it("rates puzzles like the desktop app and never repeats one", async () => {
        const run = make();
        const p = (await run("training_record_puzzle", attempt({}))) as PuzzleProfile;
        expect(p).toMatchObject({ rating: 1020, attempts: 1, solved: 1 });
        expect(p.themeStats[0]).toMatchObject({ theme: "fork", recentSolved: 1 });
        const next = (await run("training_themed_puzzles", {
            themes: ["fork"],
            minRating: 800,
            maxRating: 1600,
            count: 10,
        })) as CoachPuzzle[];
        expect(next.map((x) => x.id)).toEqual([3]);
    });

    it("counts today in your own time zone", async () => {
        const run = make();
        await run("training_record_puzzle", attempt({}));
        await run("training_record_puzzle", attempt({ puzzleId: 2, weakness: "Tactics" }));
        const today = async (tz: number) =>
            (await run("training_today", { tzOffsetMinutes: tz })) as TodayCounts;
        expect(await today(-300)).toMatchObject({
            date: "2026-12-26",
            warmupPuzzles: 1,
            focusPuzzles: 1,
        });
        expect(await today(60)).toMatchObject({ date: "2026-12-27", warmupPuzzles: 1 });
    });

    it("marks can be set and taken back", async () => {
        const run = make();
        const mark = (on: boolean) =>
            run("training_set_mark", { date: "2026-12-26", mark: "skip:warmup", on });
        const marks = async () =>
            ((await run("training_today", { tzOffsetMinutes: 0 })) as TodayCounts).marks;
        await mark(true);
        expect(await marks()).toEqual(["skip:warmup"]);
        await mark(false);
        expect(await marks()).toEqual([]);
    });

    it("gives each repertoire line its own number and keeps it on an edit", async () => {
        const run = make();
        const line = { id: null, side: "white", name: "London", moves: "d2d4", source: "mine" };
        const first = await run("training_rep_save_line", { line });
        const second = await run("training_rep_save_line", { line });
        expect(second).not.toBe(first);
        await run("training_rep_save_line", { line: { ...line, id: first, name: "Jobava" } });
        const lines = (await run("training_rep_lines")) as RepLine[];
        expect(lines.map((l) => l.name)).toEqual(["Jobava", "London"]);
    });

    it("earns one endgame star per day", async () => {
        const run = make();
        const go = () =>
            run("training_endgame_record", {
                attempt: { drillId: "queen", success: true, clean: true, moves: 9 },
                tzOffsetMinutes: 0,
            }) as Promise<EndgameStat[]>;
        await go();
        expect((await go())[0]).toMatchObject({ attempts: 2, successes: 2, cleanDays: 1 });
        at.now = new Date("2026-12-27T10:00:00Z");
        expect((await go())[0].cleanDays).toBe(2);
    });

    it("gives different puzzle ids different numbers", () => {
        expect(puzzleNumber("00sHx")).not.toBe(puzzleNumber("00shx"));
    });
});

describe("engine output", () => {
    it("reads scores, mates and lines, and skips bounds", () => {
        expect(
            parseInfo("info depth 14 seldepth 20 multipv 2 score cp -35 nodes 1 pv e7e5 g1f3"),
        ).toEqual([2, { cp: -35, mate: null }, ["e7e5", "g1f3"]]);
        expect(parseInfo("info depth 9 score mate -3 pv a1a2")?.[1]).toEqual({
            cp: -1000,
            mate: -3,
        });
        expect(parseInfo("info depth 9 score cp 20 lowerbound pv a1a2")).toBeNull();
        expect(parseInfo("info string NNUE enabled")).toBeNull();
    });
});
