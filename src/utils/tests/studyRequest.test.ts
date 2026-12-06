import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@/utils/training", async (orig) => ({
    ...(await orig<any>()),
    training: {
        repLines: async () => [{ id: 1, side: "white", name: "London: main line", moves: "d2d4" }],
    },
}));

import { createMaterial } from "@/components/coach/studies/studyBuilder";

describe("study request material", () => {
    it("leaves the player's openings out of general topics by default", async () => {
        const m = await createMaterial("Pawn strategy and taking space", false);
        const text = JSON.stringify(m);
        expect(text).not.toMatch(/London|Scandinavian/);
        expect(m).not.toHaveProperty("repertoire");
        expect(m.use_my_openings).toBe(false);
    });

    it("includes the player's openings when asked to", async () => {
        const m = await createMaterial("Middle game plans", true);
        expect(JSON.stringify(m.player)).toMatch(/London/);
        expect(m.repertoire).toEqual([{ side: "white", name: "London: main line" }]);
        expect(m.use_my_openings).toBe(true);
    });
});
