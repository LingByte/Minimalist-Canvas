import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@canvas/lib/production/storyboard-plan", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@canvas/lib/production/storyboard-plan")>();
    return { ...actual, planEpisodeShots: vi.fn() };
});

vi.mock("@canvas/lib/production/patch-production", () => ({
    patchProductionState: vi.fn(),
}));

import { createEmptyProductionState } from "@canvas/lib/production/defaults";
import { patchProductionState } from "@canvas/lib/production/patch-production";
import { planEpisodeShots } from "@canvas/lib/production/storyboard-plan";
import type { ProductionShot } from "@canvas/lib/production/types";
import type { AiConfig } from "@canvas/stores/use-config-store";
import { useProductionStore } from "./use-production-store";
import { useProductionStoryboardJobsStore } from "./use-production-storyboard-jobs-store";

const plan = vi.mocked(planEpisodeShots);
const patch = vi.mocked(patchProductionState);
const dummyConfig = {} as AiConfig;

function shot(episode: number, id: string): ProductionShot {
    return {
        id,
        episode,
        scene: `${episode}-1`,
        characters: [],
        prompt: "走。/",
        subtitle: "",
        duration: 30,
        takes: [],
        trimIn: 0,
        include: true,
    };
}

describe("production storyboard jobs", () => {
    beforeEach(() => {
        plan.mockReset();
        patch.mockReset();
        useProductionStoryboardJobsStore.setState({ plans: {}, autofills: {}, videoProgress: {} });
        useProductionStore.setState({
            scriptId: "script-board",
            state: createEmptyProductionState(),
            loading: false,
            saving: false,
            dirty: false,
            error: "",
        });
        patch.mockImplementation(async (_scriptId, recipe) => {
            useProductionStore.getState().update(recipe);
            return useProductionStore.getState().state!;
        });
    });

    it("plans unplanned episodes in order and persists shots after leaving the panel", async () => {
        plan.mockImplementation(async ({ episode }) => [shot(episode, `s${episode}`)]);
        const result = await useProductionStoryboardJobsStore.getState().runStoryboardPlan({
            scriptId: "script-board",
            episodes: [1, 2],
            texts: { 1: "第一集", 2: "第二集" },
            config: dummyConfig,
            model: "text",
        });
        expect(result.status).toBe("done");
        expect(result.done).toBe(2);
        expect(plan).toHaveBeenCalledTimes(2);
        expect(useProductionStore.getState().state?.shots.map((item) => item.episode)).toEqual([1, 2]);
    });

    it("keeps later episodes running after one episode fails", async () => {
        plan.mockRejectedValueOnce(new Error("upstream")).mockResolvedValueOnce([shot(2, "s2")]);
        const result = await useProductionStoryboardJobsStore.getState().runStoryboardPlan({
            scriptId: "script-board",
            episodes: [1, 2],
            texts: { 1: "第一集", 2: "第二集" },
            config: dummyConfig,
            model: "text",
        });
        expect(result.done).toBe(1);
        expect(result.failed).toBe(1);
        expect(useProductionStore.getState().state?.shots).toHaveLength(1);
    });
});
