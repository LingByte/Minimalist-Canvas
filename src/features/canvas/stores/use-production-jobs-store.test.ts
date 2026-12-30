import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@canvas/lib/production/generation", () => ({
    generateAssetImage: vi.fn(),
    productionImageLogClientId: (id: string) => `production-image:${id}`,
}));

vi.mock("@canvas/lib/production/asset-image-batch", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@canvas/lib/production/asset-image-batch")>();
    return {
        ...actual,
        productionAssetImageGate: actual.createAssetImageGate(5, 0),
    };
});

vi.mock("@canvas/lib/production/patch-production", () => ({
    patchProductionAssetImage: vi.fn(),
}));

const disk = vi.hoisted(() => ({
    state: null as ReturnType<typeof createEmptyProductionState> | null,
}));

vi.mock("@canvas/lib/production/repository", () => ({
    getProduction: async () =>
        disk.state ? { scriptId: "script-batch", state: disk.state, updatedAt: "" } : null,
    saveProduction: async (_scriptId: string, state: NonNullable<typeof disk.state>) => {
        disk.state = state;
        return { scriptId: "script-batch", state, updatedAt: "" };
    },
}));

import {
    buildPropAsset,
    buildSceneAssetFromGroup,
    ensureAssetVariants,
    patchAssetVariant,
} from "@canvas/lib/production/asset-variants";
import { createEmptyProductionState } from "@canvas/lib/production/defaults";
import { generateAssetImage } from "@canvas/lib/production/generation";
import { patchProductionAssetImage } from "@canvas/lib/production/patch-production";
import { DEFAULT_STYLE } from "@canvas/lib/production/prompts";
import type { AiConfig } from "@canvas/stores/use-config-store";
import { useProductionJobsStore } from "./use-production-jobs-store";
import { useProductionStore } from "./use-production-store";

const generate = vi.mocked(generateAssetImage);
const patchImage = vi.mocked(patchProductionAssetImage);
const dummyConfig = {} as AiConfig;

function liveAssets() {
    return useProductionStore.getState().state?.assets ?? [];
}

describe("production image batch", () => {
    beforeEach(() => {
        generate.mockReset();
        patchImage.mockReset();
        useProductionJobsStore.setState({ jobs: {}, batches: {} });
        useProductionStore.setState({
            scriptId: "script-batch",
            state: createEmptyProductionState(),
            loading: false,
            saving: false,
            dirty: false,
            error: "",
        });
        disk.state = createEmptyProductionState();
        patchImage.mockImplementation(async (_scriptId, assetId, url, variantId) => {
            const apply = (assets: ReturnType<typeof liveAssets>) =>
                assets.map((item) =>
                    item.id === assetId && variantId
                        ? patchAssetVariant(item, variantId, {
                              imageUrl: url,
                              candidates: [...(ensureAssetVariants(item).variants?.find((v) => v.id === variantId)?.candidates ?? []), url],
                          })
                        : item,
                );
            const live = useProductionStore.getState();
            if (live.state) {
                const next = { ...live.state, assets: apply(live.state.assets) };
                useProductionStore.setState({ ...live, state: next });
                disk.state = next;
                return;
            }
            if (disk.state) disk.state = { ...disk.state, assets: apply(disk.state.assets) };
        });
    });

    it("draws missing plates with at most 5 in flight and chains night after day", async () => {
        const props = Array.from({ length: 7 }, (_, index) => buildPropAsset({ name: `道具${index + 1}` }, DEFAULT_STYLE));
        const scene = ensureAssetVariants(buildSceneAssetFromGroup({ location: "诊所" }, DEFAULT_STYLE));
        useProductionStore.setState((store) => ({
            ...store,
            state: createEmptyProductionState({ assets: [...props, scene] }),
        }));

        let inFlight = 0;
        let peak = 0;
        const nightCalls: Array<string[] | undefined> = [];
        generate.mockImplementation(async (params) => {
            inFlight += 1;
            peak = Math.max(peak, inFlight);
            if (params.references?.length) nightCalls.push(params.references);
            await new Promise((resolve) => setTimeout(resolve, 20));
            inFlight -= 1;
            return { url: `https://cdn/${params.logTitle || "img"}.png`, logClientId: params.logClientId || "log" };
        });

        const result = await useProductionJobsStore.getState().runAssetImageBatch({
            scriptId: "script-batch",
            config: dummyConfig,
            model: "image-test",
        });

        expect(peak).toBeLessThanOrEqual(5);
        expect(peak).toBeGreaterThan(1);
        expect(result.status).toBe("done");
        expect(result.done).toBe(result.total);
        expect(generate).toHaveBeenCalledTimes(result.total);
        expect(liveAssets().every((asset) => ensureAssetVariants(asset).variants?.every((variant) => variant.imageUrl))).toBe(
            true,
        );
        expect(nightCalls.some((refs) => refs?.some((url) => url.includes("诊所")))).toBe(true);
    });

    it("keeps drawing other plates when one fails after retries", async () => {
        const ok = buildPropAsset({ name: "杯子" }, DEFAULT_STYLE);
        const bad = buildPropAsset({ name: "坏掉的灯" }, DEFAULT_STYLE);
        useProductionStore.setState((store) => ({
            ...store,
            state: createEmptyProductionState({ assets: [ok, bad] }),
        }));
        generate.mockImplementation(async (params) => {
            if (params.logTitle === "坏掉的灯") throw new Error("invalid api key");
            return { url: "https://cdn/ok.png", logClientId: params.logClientId || "log" };
        });

        const result = await useProductionJobsStore.getState().runAssetImageBatch({
            scriptId: "script-batch",
            config: dummyConfig,
            model: "image-test",
        });

        expect(result.status).toBe("failed");
        expect(result.done).toBe(1);
        expect(result.failed).toBe(1);
        expect(liveAssets().find((item) => item.id === ok.id)?.imageUrl).toBe("https://cdn/ok.png");
    });

    it("keeps generating after the editor session is cleared", async () => {
        const props = Array.from({ length: 3 }, (_, index) => buildPropAsset({ name: `道具${index + 1}` }, DEFAULT_STYLE));
        const state = createEmptyProductionState({ assets: props });
        useProductionStore.setState((store) => ({ ...store, state }));
        disk.state = state;
        generate.mockImplementation(async (params) => {
            await new Promise((resolve) => setTimeout(resolve, 30));
            return { url: `https://cdn/${params.logTitle || "img"}.png`, logClientId: params.logClientId || "log" };
        });

        const pending = useProductionJobsStore.getState().runAssetImageBatch({
            scriptId: "script-batch",
            config: dummyConfig,
            model: "image-test",
        });
        await vi.waitFor(() => expect(generate).toHaveBeenCalled());
        useProductionStore.getState().reset();
        const result = await pending;

        expect(result.status).toBe("done");
        expect(disk.state?.assets.every((asset) => asset.imageUrl?.startsWith("https://cdn/"))).toBe(true);
    });
});
