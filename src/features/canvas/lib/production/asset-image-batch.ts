import {
    ensureAssetVariants,
    resolvedVariantImageUrl,
    variantDrawOrder,
    variantReferenceUrl,
} from "./asset-variants";
import type { ProductionAsset, ProductionAssetVariant } from "./types";

/** Auto-draw keeps at most this many image requests in flight. */
export const ASSET_IMAGE_BATCH_CONCURRENCY = 5;
/** Minimum gap between starting two image requests, even when slots are free. */
export const ASSET_IMAGE_START_INTERVAL_MS = 450;
export const ASSET_IMAGE_BATCH_RETRIES = 3;

export type AssetImagePlate = {
    asset: ProductionAsset;
    variant: ProductionAssetVariant;
};

export function listMissingAssetPlates(assets: ProductionAsset[]): AssetImagePlate[] {
    const plates: AssetImagePlate[] = [];
    for (const raw of assets) {
        const asset = ensureAssetVariants(raw);
        for (const variant of variantDrawOrder(asset)) {
            if (resolvedVariantImageUrl(variant)) continue;
            plates.push({ asset, variant });
        }
    }
    return plates;
}

export function plateNeedsReference(variant: ProductionAssetVariant) {
    return variant.slot === "night" || variant.slot === "outfit_b";
}

export function listReadyAssetPlates(
    assets: ProductionAsset[],
    runningKeys: ReadonlySet<string> = new Set(),
): AssetImagePlate[] {
    return listMissingAssetPlates(assets).filter(({ asset, variant }) => {
        if (runningKeys.has(`${asset.id}:${variant.id}`)) return false;
        if (!plateNeedsReference(variant)) return true;
        return Boolean(variantReferenceUrl(asset, variant));
    });
}

export function isRateLimitedImageError(error: unknown) {
    const message = error instanceof Error ? error.message : String(error ?? "");
    return /\b429\b|rate.?limit|too many requests|限流|稍后|繁忙|饱和/i.test(message);
}

export function isRetryableImageError(error: unknown) {
    if (error && typeof error === "object" && (error as { name?: string }).name === "AbortError") return false;
    const message = error instanceof Error ? error.message : String(error ?? "");
    if (/unauthori[sz]ed|authentication|api[ _-]?key|余额不足|额度不足|鉴权/i.test(message)) return false;
    return true;
}

type Waiter = () => void;

/** Caps in-flight work and spaces out starts so a burst cannot stampede the image API. */
export function createAssetImageGate(
    concurrency = ASSET_IMAGE_BATCH_CONCURRENCY,
    startIntervalMs = ASSET_IMAGE_START_INTERVAL_MS,
) {
    let active = 0;
    let nextStartAt = 0;
    const waiters: Waiter[] = [];

    const pump = () => {
        while (active < concurrency && waiters.length) {
            const next = waiters.shift();
            if (!next) break;
            active += 1;
            next();
        }
    };

    return {
        activeCount: () => active,
        async acquire(signal?: AbortSignal) {
            if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
            if (waiters.length || active >= concurrency) {
                await new Promise<void>((resolve, reject) => {
                    const onAbort = () => {
                        const index = waiters.indexOf(grant);
                        if (index >= 0) waiters.splice(index, 1);
                        reject(new DOMException("Aborted", "AbortError"));
                    };
                    const grant = () => {
                        signal?.removeEventListener("abort", onAbort);
                        resolve();
                    };
                    waiters.push(grant);
                    signal?.addEventListener("abort", onAbort, { once: true });
                });
            } else {
                active += 1;
            }
            const now = Date.now();
            const waitMs = Math.max(0, nextStartAt - now);
            nextStartAt = Math.max(now, nextStartAt) + startIntervalMs;
            if (!waitMs) return;
            try {
                await new Promise<void>((resolve, reject) => {
                    const timer = setTimeout(() => {
                        signal?.removeEventListener("abort", onAbort);
                        resolve();
                    }, waitMs);
                    const onAbort = () => {
                        clearTimeout(timer);
                        reject(new DOMException("Aborted", "AbortError"));
                    };
                    if (signal?.aborted) {
                        clearTimeout(timer);
                        reject(new DOMException("Aborted", "AbortError"));
                        return;
                    }
                    signal?.addEventListener("abort", onAbort, { once: true });
                });
            } catch (error) {
                active = Math.max(0, active - 1);
                pump();
                throw error;
            }
        },
        release() {
            active = Math.max(0, active - 1);
            pump();
        },
    };
}

export const productionAssetImageGate = createAssetImageGate();
