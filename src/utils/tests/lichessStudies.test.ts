import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));
const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { sendChapters } from "@/components/coach/studies/studyBuilder";
import type { ChapterSpec } from "@/components/coach/studies/studyPgn";
import { __setStudyApiDeps, createStudy, LichessAuthError } from "@/utils/lichess/studies";
import type { Study } from "@/utils/training";

type Call = { url: string; method: string; body: string };
let calls: Call[] = [];
let responder: (c: Call) => Response;

beforeEach(() => {
    calls = [];
    invoke.mockReset();
    __setStudyApiDeps(
        async (url, init) => {
            const c = { url, method: init?.method ?? "GET", body: String(init?.body ?? "") };
            calls.push(c);
            return responder(c);
        },
        async () => {},
    );
});

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });

describe("Lichess study API", () => {
    it("creates private studies", async () => {
        responder = () => json({ id: "AbCdEfGh" });
        expect(await createStudy("tok", "Coach: My mistakes")).toBe("AbCdEfGh");
        const body = new URLSearchParams(calls[0].body);
        expect(calls[0].url).toBe("https://lichess.org/api/study");
        expect(body.get("visibility")).toBe("private");
    });

    it("waits and retries after a 429", async () => {
        let n = 0;
        responder = () => (n++ === 0 ? new Response("", { status: 429 }) : json({ id: "X" }));
        expect(await createStudy("tok", "x")).toBe("X");
        expect(calls).toHaveLength(2);
    });

    it("reports a missing study scope as a login problem", async () => {
        responder = () => new Response("Missing scope", { status: 403 });
        await expect(createStudy("tok", "x")).rejects.toBeInstanceOf(LichessAuthError);
    });
});

describe("sending chapters", () => {
    it("creates the study, imports gamebook chapters, removes the empty first chapter", async () => {
        responder = (c) => {
            if (c.url.endsWith("/api/study")) return json({ id: "STUDY001" });
            if (c.url.includes("/import-pgn")) {
                const name = new URLSearchParams(c.body).get("name");
                return json({ chapters: [{ id: name === "A" ? "CHAPTERA" : "CHAPTERB", name }] });
            }
            if (c.url.endsWith(".pgn?comments=false&variations=false"))
                return new Response(
                    [
                        '[ChapterName "Chapter 1"]',
                        '[ChapterURL "https://lichess.org/study/STUDY001/EMPTY001"]',
                        "",
                        "*",
                        "",
                        '[ChapterName "A"]',
                        '[ChapterURL "https://lichess.org/study/STUDY001/CHAPTERA"]',
                        "",
                        "*",
                    ].join("\n"),
                );
            return new Response(null, { status: 204 });
        };
        invoke.mockImplementation(async (cmd: string) => {
            if (cmd === "training_study_save") return 5;
            if (cmd === "training_study_chapters") return [];
            if (cmd === "training_retired_mistakes") return [];
            if (cmd === "training_study_save_chapter") return 1;
            return null;
        });
        const study: Study = {
            id: null,
            kind: "mistakes",
            title: "Coach: My mistakes",
            topic: null,
            lichessId: null,
            signatures: [],
            side: null,
            createdAt: null,
            updatedAt: null,
            chapterCount: 0,
        };
        const spec = (name: string): ChapterSpec => ({
            source: `lesson:t:${name}`,
            name,
            side: "white",
            fen: null,
            moves: ["e4", "e5", "Nf3"],
            comments: {},
            wrong: [],
        });
        const r = await sendChapters("tok", study, [
            spec("A"),
            spec("B"),
            { ...spec("Bad"), moves: ["e5"] },
        ]);
        expect(r.sent).toBe(2);
        expect(r.failed[0]).toContain("Bad");
        expect(r.study.lichessId).toBe("STUDY001");
        const imp = calls.filter((c) => c.url.includes("/import-pgn"));
        expect(new URLSearchParams(imp[0].body).get("mode")).toBe("gamebook");
        expect(new URLSearchParams(imp[0].body).get("orientation")).toBe("white");
        const deleted = calls.filter((c) => c.method === "DELETE").map((c) => c.url);
        expect(deleted).toEqual(["https://lichess.org/api/study/STUDY001/EMPTY001"]);
        const saved = invoke.mock.calls.filter((c) => c[0] === "training_study_save_chapter");
        expect(saved.map((c) => c[1].chapter.lichessChapterId)).toEqual(["CHAPTERA", "CHAPTERB"]);
    });
});
