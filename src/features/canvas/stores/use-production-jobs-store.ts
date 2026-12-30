import { create } from "zustand";

import {
    ASSET_IMAGE_BATCH_CONCURRENCY,
    ASSET_IMAGE_BATCH_RETRIES,
    isRateLimitedImageError,
    isRetryableImageError,
    listMissingAssetPlates,
    listReadyAssetPlates,
    productionAssetImageGate,
} from "@canvas/lib/production/asset-image-batch";
import { ensureAssetVariants, selectedVariant, variantDrawPrompt, variantReferenceUrl } from "@canvas/lib/production/asset-variants";
import { generateAssetImage, productionImageLogClientId } from "@canvas/lib/production/generation";
import { patchProductionAssetImage } from "@canvas/lib/production/patch-production";
import { resolveProductionReferenceUrl, variantImageStorageKey } from "@canvas/lib/production/production-media";
import { getProduction } from "@canvas/lib/production/repository";
import type { ProductionAsset, ProductionAssetVariant } from "@canvas/lib/production/types";
import type { AiConfig } from "@canvas/stores/use-config-store";
import { useProductionStore } from "@canvas/stores/use-production-store";

export type ProductionImageJob = {
    key: string;
    scriptId: string;
    assetId: string;
    variantId: string;
    assetName: string;
    status: "running" | "success" | "failed";
    error?: string;
    startedAt: number;
};

export type ProductionImageBatch = {
    scriptId: string;
    status: "running" | "done" | "failed" | "stopped";
    total: number;
    done: number;
    failed: number;
    startedAt: number;
};

type EnqueueAssetImageInput = {
    scriptId: string;
    asset: ProductionAsset;
    variant?: ProductionAssetVariant;
    config: AiConfig;
    model: string;
    signal?: AbortSignal;
};

type RunAssetImageBatchInput = {
    scriptId: string;
    config: AiConfig;
    model: string;
};

type ProductionJobsStore = {
    jobs: Record<string, ProductionImageJob>;
    batches: Record<string, ProductionImageBatch>;
    enqueueAssetImage: (input: EnqueueAssetImageInput) => Promise<void>;
    runAssetImageBatch: (input: RunAssetImageBatchInput) => Promise<ProductionImageBatch>;
    stopAssetImageBatch: (scriptId: string) => void;
    isAssetImageRunning: (scriptId: string, assetId: string, variantId?: string) => boolean;
    isAssetImageBatchRunning: (scriptId: string) => boolean;
    runningCount: (scriptId: string) => number;
    runningKeys: (scriptId: string) => string[];
};

const batchControllers = new Map<string, AbortController>();

function jobKey(scriptId: string, assetId: string, variantId: string) {
    return `${scriptId.trim()}:image:${assetId.trim()}:${variantId.trim()}`;
}

function plateKey(assetId: string, variantId: string) {
    return `${assetId.trim()}:${variantId.trim()}`;
}

function assetImageSize(ratio?: string) {
    if (ratio === "1:1") return "1024x1024";
    if (ratio === "9:16" || ratio === "3:4") return "1024x1792";
    return "1792x1024";
}

function isAbortError(error: unknown) {
    return Boolean(error && typeof error === "object" && (error as { name?: string }).name === "AbortError");
}

function wait(ms: number, signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
            reject(new DOMException("Aborted", "AbortError"));
            return;
        }
        const timer = setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            clearTimeout(timer);
            reject(new DOMException("Aborted", "AbortError"));
        };
        signal?.addEventListener("abort", onAbort, { once: true });
    });
}

async function loadAssets(scriptId: string): Promise<ProductionAsset[]> {
    const live = useProductionStore.getState();
    if (live.scriptId === scriptId && live.state) return live.state.assets;
    try {
        const record = await getProduction(scriptId);
        return record?.state.assets ?? [];
    } catch {
        return [];
    }
}

function runningPlateKeys(jobs: Record<string, ProductionImageJob>, scriptId: string) {
    return new Set(
        Object.values(jobs)
            .filter((job) => job.scriptId === scriptId && job.status === "running")
            .map((job) => plateKey(job.assetId, job.variantId)),
    );
}

export const useProductionJobsStore = create<ProductionJobsStore>((set, get) => ({
    jobs: {},
    batches: {},
    isAssetImageRunning: (scriptId, assetId, variantId) => {
        if (variantId) return get().jobs[jobKey(scriptId, assetId, variantId)]?.status === "running";
        return Object.values(get().jobs).some(
            (job) => job.scriptId === scriptId && job.assetId === assetId && job.status === "running",
        );
    },
    isAssetImageBatchRunning: (scriptId) => get().batches[scriptId]?.status === "running",
    runningCount: (scriptId) =>
        Object.values(get().jobs).filter((job) => job.scriptId === scriptId && job.status === "running").length +
        (get().batches[scriptId]?.status === "running" ? 1 : 0),
    runningKeys: (scriptId) => {
        const keys = Object.values(get().jobs)
            .filter((job) => job.scriptId === scriptId && job.status === "running")
            .map((job) => `image:${job.assetId}:${job.variantId}`);
        if (get().batches[scriptId]?.status === "running") keys.push(`image-batch:${scriptId}`);
        return keys;
    },
    enqueueAssetImage: async (input) => {
        const scriptId = input.scriptId.trim();
        const live = ensureAssetVariants(input.asset);
        const assetId = live.id.trim();
        const variant = input.variant ?? selectedVariant(live);
        const variantId = variant?.id.trim() || "";
        if (!scriptId || !assetId || !variant || !variantId) return;
        const key = jobKey(scriptId, assetId, variantId);
        if (get().jobs[key]?.status === "running") return;

        set((state) => ({
            jobs: {
                ...state.jobs,
                [key]: {
                    key,
                    scriptId,
                    assetId,
                    variantId,
                    assetName: live.name,
                    status: "running",
                    startedAt: Date.now(),
                },
            },
        }));

        let acquired = false;
        try {
            await productionAssetImageGate.acquire(input.signal);
            acquired = true;
            let lastError: unknown;
            for (let attempt = 1; attempt <= ASSET_IMAGE_BATCH_RETRIES; attempt += 1) {
                try {
                    const latestAssets = await loadAssets(scriptId);
                    const latest = ensureAssetVariants(latestAssets.find((item) => item.id === assetId) ?? live);
                    const latestVariant = latest.variants?.find((item) => item.id === variantId) ?? variant;
                    const reference = variantReferenceUrl(latest, latestVariant);
                    const referencePlate =
                        latestVariant.slot === "night"
                            ? latest.variants?.find((item) => item.slot === "day")
                            : latestVariant.slot === "outfit_b"
                              ? latest.variants?.find((item) => item.slot === "outfit_a")
                              : undefined;
                    const referenceUrl = reference
                        ? await resolveProductionReferenceUrl(
                              referencePlate ? variantImageStorageKey(referencePlate) : undefined,
                              reference,
                          )
                        : undefined;
                    const result = await generateAssetImage({
                        config: input.config,
                        model: input.model,
                        prompt: variantDrawPrompt(latestVariant, latest.prompt),
                        size: assetImageSize(latest.ratio),
                        references: referenceUrl ? [referenceUrl] : undefined,
                        signal: input.signal,
                        logClientId: productionImageLogClientId(`${assetId}:${variantId}`),
                        logTitle: latest.name,
                    });
                    await patchProductionAssetImage(scriptId, assetId, result.url, variantId, result.storageKey);
                    set((state) => ({
                        jobs: {
                            ...state.jobs,
                            [key]: {
                                ...(state.jobs[key] || {
                                    key,
                                    scriptId,
                                    assetId,
                                    variantId,
                                    assetName: live.name,
                                    startedAt: Date.now(),
                                }),
                                status: "success",
                                error: undefined,
                            },
                        },
                    }));
                    return;
                } catch (error) {
                    lastError = error;
                    if (isAbortError(error)) throw error;
                    if (!isRetryableImageError(error) || attempt >= ASSET_IMAGE_BATCH_RETRIES) throw error;
                    const delay = isRateLimitedImageError(error) ? 4000 * attempt : 800 * attempt;
                    await wait(delay, input.signal);
                }
            }
            throw lastError instanceof Error ? lastError : new Error(String(lastError ?? "image generation failed"));
        } catch (error) {
            if (isAbortError(error)) {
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
                            variantId,
                            assetName: live.name,
                            startedAt: Date.now(),
                        }),
                        status: "failed",
                        error: message,
                    },
                },
            }));
            throw error;
        } finally {
            if (acquired) productionAssetImageGate.release();
        }
    },
    stopAssetImageBatch: (scriptId) => {
        batchControllers.get(scriptId.trim())?.abort();
    },
    runAssetImageBatch: async (input) => {
        const scriptId = input.scriptId.trim();
        if (!scriptId) throw new Error("scriptId required");
        if (get().batches[scriptId]?.status === "running") return get().batches[scriptId]!;

        batchControllers.get(scriptId)?.abort();
        const controller = new AbortController();
        batchControllers.set(scriptId, controller);

        const initial = listMissingAssetPlates(await loadAssets(scriptId));
        const batch: ProductionImageBatch = {
            scriptId,
            status: "running",
            total: initial.length,
            done: 0,
            failed: 0,
            startedAt: Date.now(),
        };
        set((state) => ({ batches: { ...state.batches, [scriptId]: batch } }));

        const failedKeys = new Set<string>();
        const inFlight = new Set<Promise<void>>();

        const publish = (partial?: Partial<ProductionImageBatch>) => {
            set((state) => {
                const current = state.batches[scriptId] || batch;
                return {
                    batches: {
                        ...state.batches,
                        [scriptId]: { ...current, ...partial },
                    },
                };
            });
        };

        try {
            while (!controller.signal.aborted) {
                const assets = await loadAssets(scriptId);
                const missing = listMissingAssetPlates(assets);
                const running = runningPlateKeys(get().jobs, scriptId);
                const ready = listReadyAssetPlates(assets, running).filter(
                    ({ asset, variant }) => !failedKeys.has(plateKey(asset.id, variant.id)),
                );
                const remaining = missing.filter(({ asset, variant }) => !failedKeys.has(plateKey(asset.id, variant.id)));
                publish({
                    done: Math.max(0, batch.total - missing.length),
                    failed: failedKeys.size,
                    status: "running",
                });

                if (!missing.length && inFlight.size === 0) break;
                if (!remaining.length && inFlight.size === 0) break;
                if (!ready.length && inFlight.size === 0 && running.size === 0) break;

                for (const plate of ready) {
                    if (controller.signal.aborted) break;
                    if (inFlight.size >= ASSET_IMAGE_BATCH_CONCURRENCY) break;
                    const key = plateKey(plate.asset.id, plate.variant.id);
                    const task = get()
                        .enqueueAssetImage({
                            scriptId,
                            asset: plate.asset,
                            variant: plate.variant,
                            config: input.config,
                            model: input.model,
                            signal: controller.signal,
                        })
                        .then(() => undefined)
                        .catch((error) => {
                            if (isAbortError(error) || controller.signal.aborted) return;
                            failedKeys.add(key);
                        })
                        .finally(() => {
                            inFlight.delete(task);
                        });
                    inFlight.add(task);
                }

                if (inFlight.size) await Promise.race(inFlight);
                else await wait(200, controller.signal);
            }
            await Promise.allSettled(inFlight);
        } catch (error) {
            if (!isAbortError(error)) throw error;
        }

        const stopped = controller.signal.aborted;
        const assets = await loadAssets(scriptId);
        const missing = listMissingAssetPlates(assets);
        const finished: ProductionImageBatch = {
            ...(get().batches[scriptId] || batch),
            done: Math.max(0, batch.total - missing.length),
            failed: failedKeys.size,
            status: stopped ? "stopped" : failedKeys.size || missing.length ? "failed" : "done",
        };
        set((state) => ({ batches: { ...state.batches, [scriptId]: finished } }));
        if (batchControllers.get(scriptId) === controller) batchControllers.delete(scriptId);
        return finished;
    },
}));
