import { beforeEach, describe, expect, it, vi } from "vitest";

const getProduction = vi.fn();
const saveProduction = vi.fn();
const update = vi.fn();
const commitLive = vi.fn(async (recipe: (state: unknown) => unknown) => {
    liveState = recipe(liveState) as typeof liveState;
    return liveState;
});

vi.mock("./repository", () => ({
    getProduction: (...args: unknown[]) => getProduction(...args),
    saveProduction: (...args: unknown[]) => saveProduction(...args),
}));

vi.mock("@canvas/stores/use-production-store", () => ({
    useProductionStore: {
        getState: () => ({
            scriptId: liveScriptId,
            state: liveState,
            update,
            commitLive,
        }),
    },
}));

let liveScriptId: string | null = null;
let liveState: { assets: Array<{ id: string; imageUrl?: string; candidates: string[] }> } | null = null;

describe("patchProductionAssetImage", () => {
    beforeEach(() => {
        liveScriptId = null;
        liveState = null;
        getProduction.mockReset();
        saveProduction.mockReset();
        update.mockReset();
        commitLive.mockClear();
        commitLive.mockImplementation(async (recipe: (state: unknown) => unknown) => {
            liveState = recipe(liveState) as typeof liveState;
            return liveState;
        });
    });

    it("writes disk when the editor is closed", async () => {
        const { patchProductionAssetImage } = await import("./patch-production");
        getProduction.mockResolvedValue({
            scriptId: "s1",
            state: {
                assets: [{ id: "a1", candidates: [], imageUrl: undefined }],
            },
        });
        saveProduction.mockImplementation(async (_id: string, state: unknown) => ({
            scriptId: "s1",
            state,
        }));

        await patchProductionAssetImage("s1", "a1", "https://x/a.png");

        expect(saveProduction).toHaveBeenCalled();
        const saved = saveProduction.mock.calls[0]?.[1] as {
            assets: Array<{ imageUrl?: string; candidates: string[] }>;
        };
        expect(saved.assets[0]?.imageUrl).toBe("https://x/a.png");
        expect(saved.assets[0]?.candidates).toContain("https://x/a.png");
        expect(commitLive).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
    });

    it("commits live state when the editor is open (no re-entrant persist)", async () => {
        const { patchProductionAssetImage } = await import("./patch-production");
        liveScriptId = "s1";
        liveState = { assets: [{ id: "a1", candidates: [] }] };

        await patchProductionAssetImage("s1", "a1", "https://x/b.png");

        expect(commitLive).toHaveBeenCalled();
        expect(getProduction).not.toHaveBeenCalled();
        expect(liveState?.assets[0]?.imageUrl).toBe("https://x/b.png");
    });

    it("stores the local storage key with a generated image", async () => {
        const { patchProductionAssetImage } = await import("./patch-production");
        liveScriptId = "s1";
        liveState = { assets: [{ id: "a1", candidates: [] }] };

        await patchProductionAssetImage("s1", "a1", "https://x/c.png", undefined, "image:c");

        expect(liveState?.assets[0]?.imageUrl).toBe("https://x/c.png");
        expect((liveState?.assets[0] as { imageStorageKey?: string } | undefined)?.imageStorageKey).toBe("image:c");
    });
});
