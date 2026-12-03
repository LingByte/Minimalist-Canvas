import { create } from "zustand";

import { generateAssetImage, productionImageLogClientId } from "@canvas/lib/production/generation";
import { patchProductionAssetImage } from "@canvas/lib/production/patch-production";
import type { ProductionAsset } from "@canvas/lib/production/types";
import type { AiConfig } from "@canvas/stores/use-config-store";

export type ProductionImageJob = {
    key: string;
    scriptId: string;
    assetId: string;
    assetName: string;
    status: "running" | "success" | "failed";
    error?: string;
    startedAt: number;
};

type EnqueueAssetImageInput = {
    scriptId: string;
    asset: ProductionAsset;
    config: AiConfig;
    model: string;
};

type ProductionJobsStore = {
    jobs: Record<string, ProductionImageJob>;
    enqueueAssetImage: (input: EnqueueAssetImageInput) => Promise<void>;
    isAssetImageRunning: (scriptId: string, assetId: string) => boolean;
    runningCount: (scriptId: string) => number;
    runningKeys: (scriptId: string) => string[];
};

function jobKey(scriptId: string, assetId: string) {
    return `${scriptId.trim()}:image:${assetId.trim()}`;
}

function assetImageSize(ratio?: string) {
    if (ratio === "16:9") return "1792x1024";
    if (ratio === "1:1") return "1024x1024";
    return "1024x1792";
}

export const useProductionJobsStore = create<ProductionJobsStore>((set, get) => ({
    jobs: {},
    isAssetImageRunning: (scriptId, assetId) => {
        const job = get().jobs[jobKey(scriptId, assetId)];
        return job?.status === "running";
    },
    runningCount: (scriptId) =>
        Object.values(get().jobs).filter((job) => job.scriptId === scriptId && job.status === "running").length,
    runningKeys: (scriptId) =>
        Object.values(get().jobs)
            .filter((job) => job.scriptId === scriptId && job.status === "running")
            .map((job) => `image:${job.assetId}`),
    enqueueAssetImage: async (input) => {
        const scriptId = input.scriptId.trim();
        const assetId = input.asset.id.trim();
        if (!scriptId || !assetId) return;
        const key = jobKey(scriptId, assetId);
        if (get().jobs[key]?.status === "running") return;

        set((state) => ({
            jobs: {
                ...state.jobs,
                [key]: {
                    key,
                    scriptId,
                    assetId,
                    assetName: input.asset.name,
                    status: "running",
                    startedAt: Date.now(),
                },
            },
        }));

        try {
            const result = await generateAssetImage({
                config: input.config,
                model: input.model,
                prompt: input.asset.prompt,
                size: assetImageSize(input.asset.ratio),
                logClientId: productionImageLogClientId(assetId),
                logTitle: input.asset.name,
            });
            // Persist first — only then mark the job successful.
            await patchProductionAssetImage(scriptId, assetId, result.url);
            set((state) => ({
                jobs: {
                    ...state.jobs,
                    [key]: {
                        ...(state.jobs[key] || {
                            key,
                            scriptId,
                            assetId,
                            assetName: input.asset.name,
                            startedAt: Date.now(),
                        }),
                        status: "success",
                        error: undefined,
                    },
                },
            }));
        } catch (error) {
            if ((error as { name?: string })?.name === "AbortError") {
                set((state) => {
                    const next = { ...state.jobs };
                    delete next[key];
                    return { jobs: next };
                });
                return;
            }
            const message = error instanceof Error ? error.message : String(error);
            set((state) => ({
                jobs: {
                    ...state.jobs,
                    [key]: {
                        ...(state.jobs[key] || {
                            key,
                            scriptId,
                            assetId,
                            assetName: input.asset.name,
                            startedAt: Date.now(),
                        }),
                        status: "failed",
                        error: message,
                    },
                },
            }));
            throw error;
        }
    },
}));
