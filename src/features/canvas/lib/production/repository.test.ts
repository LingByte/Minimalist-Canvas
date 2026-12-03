import { beforeEach, describe, expect, it, vi } from "vitest";

const memory = new Map<string, unknown>();

vi.mock("@canvas/services/fs-store", () => ({
    kvStore: () => ({
        getItem: async <T>(key: string) => (memory.has(key) ? (memory.get(key) as T) : null),
        setItem: async <T>(key: string, value: T) => {
            memory.set(key, value);
            return value;
        },
        removeItem: async (key: string) => {
            memory.delete(key);
        },
    }),
}));

import { createEmptyProductionState } from "./defaults";
import { deleteProduction, ensureProduction, getProduction, saveProduction } from "./repository";

describe("production repository", () => {
    beforeEach(() => {
        memory.clear();
    });

    it("creates, saves, and deletes production state by scriptId", async () => {
        const created = await ensureProduction("script-1", { textModel: "gpt-test" });
        expect(created.scriptId).toBe("script-1");
        expect(created.state.textModel).toBe("gpt-test");
        expect(created.state.assets).toEqual([]);

        const updated = await saveProduction("script-1", {
            ...created.state,
            assets: [
                {
                    id: "a1",
                    kind: "character",
                    name: "苏云",
                    prompt: "portrait",
                    candidates: [],
                },
            ],
        });
        expect(updated.state.assets).toHaveLength(1);

        const loaded = await getProduction("script-1");
        expect(loaded?.state.assets[0]?.name).toBe("苏云");

        await deleteProduction("script-1");
        expect(await getProduction("script-1")).toBeNull();
    });

    it("normalizes empty state defaults", () => {
        const state = createEmptyProductionState();
        expect(state.maxShots).toBe(8);
        expect(state.edit.aspect).toBe("9:16");
        expect(state.style.length).toBeGreaterThan(0);
    });
});
