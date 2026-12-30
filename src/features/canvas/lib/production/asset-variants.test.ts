import { describe, expect, it } from "vitest";

import {
    appendVariantCandidate,
    buildCharacterAsset,
    buildSceneAssetFromGroup,
    clampCharacterOutfits,
    ensureAssetVariants,
    pickVariantForShot,
    pruneVariantCandidates,
    removeVariantCandidate,
    resolvedShotAssetImageUrl,
    resolvedVariantImageUrl,
    shotImageReferences,
    upgradeAssetWithIncoming,
} from "./asset-variants";
import { DEFAULT_STYLE } from "./prompts";
import type { ProductionShot } from "./types";

describe("clampCharacterOutfits", () => {
    it("keeps only a valid pair with styling and evidence", () => {
        expect(
            clampCharacterOutfits([
                { label: "A", styling: "夹克", evidence: "裹上外卖夹克", episodes: [1] },
                { label: "B", styling: "手术服", evidence: "换上手术服", episodes: [5] },
                { label: "C", styling: "extra", evidence: "ignore", episodes: [6] },
            ]),
        ).toHaveLength(2);
    });

    it("drops incomplete outfits instead of inventing a second look", () => {
        expect(
            clampCharacterOutfits([
                { label: "A", styling: "夹克", evidence: "", episodes: [1] },
                { label: "B", styling: "", evidence: "换装", episodes: [2] },
            ]),
        ).toEqual([]);
    });
});

describe("build assets", () => {
    it("builds day and night scene plates for one location", () => {
        const asset = buildSceneAssetFromGroup(
            {
                location: "Nate's Apartment",
                day: {
                    location: "Nate's Apartment",
                    time: "日",
                    interior: "内",
                    description: "小公寓",
                    lighting: "自然光",
                    episodes: [1],
                },
            },
            DEFAULT_STYLE,
        );
        expect(asset.kind).toBe("scene");
        expect(asset.ratio).toBe("16:9");
        expect(asset.variants?.map((item) => item.slot)).toEqual(["day", "night"]);
        expect(asset.prompt).toContain("横屏16:9");
        expect(asset.variants?.[1]?.prompt).toMatch(/夜|夜间/);
    });

    it("builds two outfit variants when outfits are valid", () => {
        const asset = buildCharacterAsset(
            {
                name: "Nate",
                role: "主角",
                appearance: "32岁",
                styling: "默认",
                episodes: [1, 5],
                outfits: [
                    { label: "外卖装", styling: "橙色夹克", evidence: "裹上外卖夹克", episodes: [1, 4] },
                    { label: "手术服", styling: "白色手术服", evidence: "换上手术服", episodes: [5, 6] },
                ],
            },
            DEFAULT_STYLE,
        );
        expect(asset.variants).toHaveLength(2);
        expect(asset.ratio).toBe("16:9");
        expect(asset.prompt).toContain("横屏16:9");
        expect(asset.prompt).toContain("四视图定妆（一张脸部细节图加三个全身三视图）");
        expect(asset.prompt).not.toContain("全身正面定妆");
        expect(asset.variants?.[0]?.slot).toBe("outfit_a");
        expect(asset.variants?.[1]?.evidence).toContain("手术服");
    });
});

describe("candidate cleanup", () => {
    it("deletes one candidate and keeps a remaining plate image", () => {
        let asset = ensureAssetVariants(buildCharacterAsset({ name: "林昊" }, DEFAULT_STYLE));
        const variantId = asset.variants?.[0]?.id || "";
        asset = appendVariantCandidate(asset, variantId, "https://cdn/a.png");
        asset = appendVariantCandidate(asset, variantId, "https://cdn/b.png");
        const next = removeVariantCandidate(asset, variantId, "https://cdn/b.png");
        const plate = next.variants?.find((item) => item.id === variantId);
        expect(plate?.candidates).toEqual(["https://cdn/a.png"]);
        expect(resolvedVariantImageUrl(plate!)).toBe("https://cdn/a.png");
    });

    it("clears the plate when the last candidate is deleted", () => {
        let asset = ensureAssetVariants(buildCharacterAsset({ name: "林昊" }, DEFAULT_STYLE));
        const variantId = asset.variants?.[0]?.id || "";
        asset = appendVariantCandidate(asset, variantId, "https://cdn/only.png");
        const next = removeVariantCandidate(asset, variantId, "https://cdn/only.png");
        const plate = next.variants?.find((item) => item.id === variantId);
        expect(plate?.candidates).toEqual([]);
        expect(plate?.imageUrl).toBeUndefined();
        expect(resolvedVariantImageUrl(plate!)).toBe("");
    });

    it("prunes unused candidates and keeps the current plate", () => {
        let asset = ensureAssetVariants(buildCharacterAsset({ name: "林昊" }, DEFAULT_STYLE));
        const variantId = asset.variants?.[0]?.id || "";
        asset = appendVariantCandidate(asset, variantId, "https://cdn/keep.png");
        asset = appendVariantCandidate(asset, variantId, "https://cdn/drop.png");
        asset = {
            ...asset,
            variants: asset.variants?.map((item) =>
                item.id === variantId ? { ...item, imageUrl: "https://cdn/keep.png" } : item,
            ),
        };
        const next = pruneVariantCandidates(asset, variantId);
        expect(next.variants?.find((item) => item.id === variantId)?.candidates).toEqual(["https://cdn/keep.png"]);
    });
});

describe("sheet ratio lock", () => {
    it("defaults missing asset ratios to 16:9 and upgrades character sheet wording", () => {
        const repaired = ensureAssetVariants({
            id: "char-legacy",
            kind: "character",
            name: "Nate",
            prompt: "角色设定图，竖屏9:16全身正面定妆",
            candidates: [],
        });
        expect(repaired.ratio).toBe("16:9");
        expect(repaired.prompt).toContain("横屏16:9");
        expect(repaired.prompt).toContain("四视图定妆（一张脸部细节图加三个全身三视图）");
        expect(repaired.prompt).not.toContain("竖屏9:16");
        expect(repaired.prompt).not.toContain("全身正面定妆");
    });

    it("keeps a user-chosen 9:16 ratio instead of forcing 16:9", () => {
        const repaired = ensureAssetVariants({
            id: "char-portrait",
            kind: "character",
            name: "Nate",
            prompt: "角色设定图，竖屏9:16四视图定妆",
            ratio: "9:16",
            candidates: [],
        });
        expect(repaired.ratio).toBe("9:16");
        expect(repaired.prompt).toContain("竖屏9:16");
        expect(repaired.prompt).not.toContain("横屏16:9");
    });
});

describe("upgradeAssetWithIncoming", () => {
    it("adds missing night plate without wiping drawn day", () => {
        const existing = ensureAssetVariants(buildSceneAssetFromGroup({ location: "公寓" }, DEFAULT_STYLE));
        const day = existing.variants?.[0];
        if (!day) throw new Error("missing day plate");
        day.imageUrl = "https://cdn/day.png";
        existing.variants = (existing.variants ?? []).filter((item) => item.slot === "day");
        const incoming = buildSceneAssetFromGroup({ location: "公寓" }, DEFAULT_STYLE);
        const upgraded = upgradeAssetWithIncoming(existing, incoming);
        expect(upgraded.variants?.map((item) => item.slot).sort()).toEqual(["day", "night"]);
        expect(upgraded.variants?.find((item) => item.slot === "day")?.imageUrl).toBe("https://cdn/day.png");
    });
});

describe("shot variant pick", () => {
    it("prefers night plate when the shot header is night", () => {
        const asset = ensureAssetVariants(buildSceneAssetFromGroup({ location: "周家餐厅" }, DEFAULT_STYLE));
        const night = asset.variants?.find((item) => item.slot === "night");
        const day = asset.variants?.find((item) => item.slot === "day");
        if (!night || !day) throw new Error("missing day or night plate");
        night.imageUrl = "https://cdn/night.png";
        day.imageUrl = "https://cdn/day.png";
        const shot = { scene: "1-1 夜 内 周家餐厅" } as ProductionShot;
        expect(pickVariantForShot(asset, shot).slot).toBe("night");
        expect(resolvedShotAssetImageUrl(asset, shot)).toBe("https://cdn/night.png");
    });

    it("keeps image-less binds off the video reference list", () => {
        const scene = ensureAssetVariants(buildSceneAssetFromGroup({ location: "出租屋" }, DEFAULT_STYLE));
        const character = ensureAssetVariants(buildCharacterAsset({ name: "林昊" }, DEFAULT_STYLE));
        const day = scene.variants?.find((item) => item.slot === "day");
        if (!day) throw new Error("missing day plate");
        day.imageUrl = "https://cdn/room.png";
        const shot = {
            scene: "1-1 日 内 出租屋",
            characters: ["林昊"],
        } as ProductionShot;
        expect(shotImageReferences(shot, [scene, character]).map((item) => item.id)).toEqual([scene.id]);
    });
});
