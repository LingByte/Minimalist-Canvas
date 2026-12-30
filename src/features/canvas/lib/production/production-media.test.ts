import { describe, expect, it } from "vitest";

import { ensureAssetVariants, buildPropAsset } from "./asset-variants";
import { createEmptyProductionState } from "./defaults";
import {
    mergePersistedProductionMedia,
    productionMediaNeedsPersist,
    variantImageStorageKey,
} from "./production-media";
import { DEFAULT_STYLE } from "./prompts";

describe("production media persist flags", () => {
    it("asks to persist remote images that have no local storage key", () => {
        const asset = ensureAssetVariants(buildPropAsset({ name: "杯子" }, DEFAULT_STYLE));
        const variantId = asset.variants?.[0]?.id || "";
        const withRemote = {
            ...asset,
            variants: asset.variants?.map((item) =>
                item.id === variantId
                    ? { ...item, imageUrl: "https://cdn/cup.png", candidates: ["https://cdn/cup.png"] }
                    : item,
            ),
            imageUrl: "https://cdn/cup.png",
            candidates: ["https://cdn/cup.png"],
        };
        expect(productionMediaNeedsPersist(createEmptyProductionState({ assets: [withRemote] }))).toBe(true);
    });

    it("does not persist when every plate already has a local key", () => {
        const asset = ensureAssetVariants(buildPropAsset({ name: "杯子" }, DEFAULT_STYLE));
        const variantId = asset.variants?.[0]?.id || "";
        const stored = {
            ...asset,
            variants: asset.variants?.map((item) =>
                item.id === variantId
                    ? {
                          ...item,
                          imageUrl: "https://cdn/cup.png",
                          imageStorageKey: "image:cup",
                          candidates: ["https://cdn/cup.png"],
                          candidateStorageKeys: ["image:cup"],
                      }
                    : item,
            ),
        };
        expect(productionMediaNeedsPersist(createEmptyProductionState({ assets: [stored] }))).toBe(false);
    });
});

describe("merge persisted production media", () => {
    it("keeps newer prompt edits while filling storage keys for the same image url", () => {
        const asset = ensureAssetVariants(buildPropAsset({ name: "杯子" }, DEFAULT_STYLE));
        const variantId = asset.variants?.[0]?.id || "";
        const current = createEmptyProductionState({
            assets: [
                {
                    ...asset,
                    prompt: "user edited prompt",
                    variants: asset.variants?.map((item) =>
                        item.id === variantId
                            ? {
                                  ...item,
                                  prompt: "user edited prompt",
                                  imageUrl: "https://cdn/cup.png",
                                  candidates: ["https://cdn/cup.png"],
                              }
                            : item,
                    ),
                },
            ],
        });
        const persisted = createEmptyProductionState({
            assets: [
                {
                    ...asset,
                    variants: asset.variants?.map((item) =>
                        item.id === variantId
                            ? {
                                  ...item,
                                  imageUrl: "https://cdn/cup.png",
                                  imageStorageKey: "image:cup",
                                  candidates: ["https://cdn/cup.png"],
                                  candidateStorageKeys: ["image:cup"],
                              }
                            : item,
                    ),
                },
            ],
        });
        const merged = mergePersistedProductionMedia(current, persisted);
        expect(merged.assets[0]?.prompt).toBe("user edited prompt");
        expect(merged.assets[0]?.variants?.[0]?.imageStorageKey).toBe("image:cup");
        expect(variantImageStorageKey(merged.assets[0]!.variants![0]!)).toBe("image:cup");
    });
});
