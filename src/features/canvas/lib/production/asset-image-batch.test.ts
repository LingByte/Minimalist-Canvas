import { describe, expect, it } from "vitest";

import { buildSceneAssetFromGroup, ensureAssetVariants } from "./asset-variants";
import {
    createAssetImageGate,
    isRateLimitedImageError,
    isRetryableImageError,
    listMissingAssetPlates,
    listReadyAssetPlates,
} from "./asset-image-batch";
import { DEFAULT_STYLE } from "./prompts";
import type { ProductionAsset } from "./types";

function sceneWithDayImage(): ProductionAsset {
    const asset = ensureAssetVariants(buildSceneAssetFromGroup({ location: "Clinic" }, DEFAULT_STYLE));
    const day = asset.variants?.find((item) => item.slot === "day");
    if (!day) throw new Error("missing day plate");
    day.imageUrl = "https://cdn/day.png";
    day.candidates = ["https://cdn/day.png"];
    return asset;
}

describe("asset image batch planning", () => {
    it("lists every missing plate, including night after day exists", () => {
        const asset = sceneWithDayImage();
        expect(listMissingAssetPlates([asset]).map((item) => item.variant.slot)).toEqual(["night"]);
    });

    it("holds night plates until the day reference exists", () => {
        const fresh = ensureAssetVariants(buildSceneAssetFromGroup({ location: "Clinic" }, DEFAULT_STYLE));
        expect(listReadyAssetPlates([fresh]).map((item) => item.variant.slot)).toEqual(["day"]);
        expect(listReadyAssetPlates([sceneWithDayImage()]).map((item) => item.variant.slot)).toEqual(["night"]);
    });
});

describe("asset image gate", () => {
    it("never starts more than the concurrency cap", async () => {
        const gate = createAssetImageGate(2, 0);
        let current = 0;
        let peak = 0;
        await Promise.all(
            Array.from({ length: 5 }, async () => {
                await gate.acquire();
                current += 1;
                peak = Math.max(peak, current);
                await new Promise((resolve) => setTimeout(resolve, 20));
                current -= 1;
                gate.release();
            }),
        );
        expect(peak).toBe(2);
    });

    it("spaces request starts even when slots are free", async () => {
        const gate = createAssetImageGate(5, 40);
        const started: number[] = [];
        await Promise.all(
            Array.from({ length: 3 }, async () => {
                await gate.acquire();
                started.push(Date.now());
                gate.release();
            }),
        );
        started.sort((a, b) => a - b);
        expect(started[1]! - started[0]!).toBeGreaterThanOrEqual(20);
        expect(started[2]! - started[1]!).toBeGreaterThanOrEqual(20);
    });
});

describe("asset image error classification", () => {
    it("treats 429 and busy upstream as rate limits", () => {
        expect(isRateLimitedImageError(new Error("HTTP 429 too many requests"))).toBe(true);
        expect(isRateLimitedImageError(new Error("上游繁忙"))).toBe(true);
        expect(isRetryableImageError(new Error("network timeout"))).toBe(true);
        expect(isRetryableImageError(new Error("invalid api key"))).toBe(false);
        expect(isRetryableImageError(Object.assign(new Error("aborted"), { name: "AbortError" }))).toBe(false);
    });
});
