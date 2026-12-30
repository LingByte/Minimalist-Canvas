import { beforeEach, describe, expect, it, vi } from "vitest";

const memory = new Map<string, unknown>();

vi.mock("@canvas/services/fs-store", () => ({
    isTauri: () => false,
    storageRoot: async () => "",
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

vi.mock("./production-folder", () => ({
    syncProductionFolder: async () => null,
    removeProductionFolder: async () => undefined,
}));

import { createEmptyProductionState, normalizeProductionState } from "./defaults";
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
        expect(state.maxShots).toBe(2);
        expect(state.edit.aspect).toBe("9:16");
        expect(state.style.length).toBeGreaterThan(0);
    });

    it("migrates an empty legacy storyboard default of 8 down to 2", () => {
        const state = normalizeProductionState({ maxShots: 8, shots: [], assets: [] });
        expect(state?.maxShots).toBe(2);
    });

    it("refuses to overwrite a populated production record with an empty snapshot", async () => {
        await saveProduction("script-keep", {
            ...createEmptyProductionState(),
            assets: [{ id: "a1", kind: "character", name: "苏云", prompt: "portrait", candidates: [] }],
            shots: [
                {
                    id: "s1",
                    episode: 1,
                    scene: "1-1",
                    characters: ["苏云"],
                    prompt: "走。/",
                    subtitle: "",
                    duration: 30,
                    takes: [],
                    trimIn: 0,
                    include: true,
                },
            ],
        });
        const kept = await saveProduction("script-keep", createEmptyProductionState());
        expect(kept.state.assets).toHaveLength(1);
        expect(kept.state.shots).toHaveLength(1);
        expect((await getProduction("script-keep"))?.state.assets[0]?.name).toBe("苏云");
    });

    it("does not replace an unreadable production record with an empty one", async () => {
        memory.set("script-bad", 1);
        await expect(ensureProduction("script-bad")).rejects.toThrow("production record unreadable");
        expect(memory.get("script-bad")).toBe(1);
    });
});
