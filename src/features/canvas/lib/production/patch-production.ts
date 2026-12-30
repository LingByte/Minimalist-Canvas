import { useProductionStore } from "@canvas/stores/use-production-store";

import { appendVariantCandidate, ensureAssetVariants } from "./asset-variants";
import { getProduction, saveProduction } from "./repository";
import type { ProductionState } from "./types";
import { enqueueProductionWrite } from "./write-queue";

function applyAssetImage(
    state: ProductionState,
    assetId: string,
    url: string,
    variantId?: string,
    storageKey?: string,
): ProductionState {
    return {
        ...state,
        assets: state.assets.map((item) => {
            if (item.id !== assetId) return item;
            const live = ensureAssetVariants(item);
            const targetId = variantId?.trim() || live.selectedVariantId || live.variants?.[0]?.id;
            if (!targetId) {
                return {
                    ...item,
                    candidates: [...item.candidates, url].filter(Boolean).slice(-8),
                    imageUrl: url,
                    imageStorageKey: storageKey || item.imageStorageKey,
                };
            }
            return appendVariantCandidate(live, targetId, url, storageKey);
        }),
    };
}

/**
 * Persist one asset image result so leaving the editor cannot drop it.
 * - Editor open: patch live state, then flush that snapshot to disk immediately.
 * - Editor closed: patch the on-disk record; if editor reopens mid-write, merge only the image.
 */
export async function patchProductionAssetImage(
    scriptId: string,
    assetId: string,
    url: string,
    variantId?: string,
    storageKey?: string,
): Promise<void> {
    const key = scriptId.trim();
    const id = assetId.trim();
    const imageUrl = url.trim();
    const mediaKey = storageKey?.trim() || undefined;
    if (!key || !id || !imageUrl) throw new Error("scriptId, assetId, and url required");

    await enqueueProductionWrite(key, async () => {
        const live = useProductionStore.getState();
        if (live.scriptId === key && live.state) {
            // Already holding the write lock — commitLive saves without re-enqueueing.
            await live.commitLive((state) => applyAssetImage(state, id, imageUrl, variantId, mediaKey));
            return;
        }

        const record = await getProduction(key);
        if (!record) throw new Error(`production state missing for ${key}`);
        await saveProduction(key, applyAssetImage(record.state, id, imageUrl, variantId, mediaKey));

        const again = useProductionStore.getState();
        if (again.scriptId === key && again.state) {
            // Editor opened mid-disk-write: merge image only (no second disk write).
            again.update((state) => applyAssetImage(state, id, imageUrl, variantId, mediaKey));
        }
    });
}

/** Generic durable patch (tests / infrequent callers). Image jobs should use patchProductionAssetImage. */
export async function patchProductionState(
    scriptId: string,
    recipe: (state: ProductionState) => ProductionState,
): Promise<ProductionState> {
    const key = scriptId.trim();
    if (!key) throw new Error("scriptId required");

    return enqueueProductionWrite(key, async () => {
        const live = useProductionStore.getState();
        if (live.scriptId === key && live.state) {
            return live.commitLive(recipe);
        }

        const record = await getProduction(key);
        if (!record) throw new Error(`production state missing for ${key}`);
        const next = recipe(record.state);
        await saveProduction(key, next);

        const again = useProductionStore.getState();
        if (again.scriptId === key && again.state) {
            again.update((state) => recipe(state));
        }
        return next;
    });
}
