import { describe, expect, it } from "vitest";

import {
    hydrateProductionAssets,
    isLegacyProductionStyle,
    needsCinematicPromptMigration,
    syncAssetsFromBreakdown,
} from "./assets-from-breakdown";
import { DEFAULT_STYLE, propPrompt } from "./prompts";
import type { ProductionAsset, ScriptBreakdown } from "./types";

const breakdown: ScriptBreakdown = {
    characters: [
        {
            name: "苏云",
            role: "主角",
            appearance: "年轻女性",
            styling: "风衣",
            voice: "清亮女声",
            episodes: [1],
        },
    ],
    scenes: [
        {
            location: "火车站",
            time: "日",
            interior: "外",
            description: "进站口",
            lighting: "阳光",
            episodes: [1],
        },
    ],
    props: [
        {
            name: "Nate's Phone",
            type: "通讯",
            description: "Black smartphone in a rugged case with a cracked top-right corner, mounted for delivery work. Insert screen reads NEW ORDER. PICKUP IN 8 MIN.",
            episodes: [1],
        },
    ],
};

describe("assets-from-breakdown", () => {
    it("builds FM-style prop prompts with cinematic prefix", () => {
        const assets = syncAssetsFromBreakdown(breakdown, [], DEFAULT_STYLE);
        const prop = assets.find((item) => item.kind === "prop");
        expect(prop?.prompt).toBe(
            propPrompt(
                {
                    name: "Nate's Phone",
                    type: "通讯",
                    description:
                        "Black smartphone in a rugged case with a cracked top-right corner, mounted for delivery work. Insert screen reads NEW ORDER. PICKUP IN 8 MIN.",
                    episodes: [1],
                },
                DEFAULT_STYLE,
            ),
        );
        expect(prop?.prompt.startsWith(DEFAULT_STYLE)).toBe(true);
        expect(prop?.prompt).toContain("道具设定图：Nate's Phone");
        expect(prop?.prompt).toContain("横屏16:9单件物品居中，纯色背景，无文字");
        expect(prop?.ratio).toBe("16:9");
    });

    it("creates assets from breakdown and keeps existing prompts by default", () => {
        const first = syncAssetsFromBreakdown(breakdown, [], DEFAULT_STYLE);
        expect(first).toHaveLength(3);
        expect(first.find((item) => item.kind === "character")?.voice).toBe("清亮女声");
        expect(first.find((item) => item.kind === "scene")?.variants?.map((item) => item.slot)).toEqual(["day", "night"]);

        const withCustom = first.map((item) =>
            item.kind === "character"
                ? {
                      ...item,
                      prompt: "custom prompt",
                      variants: item.variants?.map((variant) => ({ ...variant, prompt: "custom prompt" })),
                  }
                : item,
        );
        const second = syncAssetsFromBreakdown(breakdown, withCustom, DEFAULT_STYLE);
        expect(second.find((item) => item.kind === "character")?.prompt).toBe("custom prompt");
        expect(second).toHaveLength(3);
    });

    it("refreshes untouched prompts when requested", () => {
        const first = syncAssetsFromBreakdown(breakdown, [], "现代 · 情感");
        const wrong = first.find((item) => item.kind === "prop");
        expect(wrong?.prompt.startsWith("现代 · 情感")).toBe(true);

        const refreshed = syncAssetsFromBreakdown(breakdown, first, DEFAULT_STYLE, {
            refreshUntouched: true,
        });
        const prop = refreshed.find((item) => item.kind === "prop");
        expect(prop?.prompt.startsWith(DEFAULT_STYLE)).toBe(true);

        const locked: ProductionAsset[] = refreshed.map((item) =>
            item.kind === "prop"
                ? {
                      ...item,
                      prompt: "hand-edited",
                      candidates: ["https://example.com/a.png"],
                      imageUrl: "https://example.com/a.png",
                      variants: item.variants?.map((variant) => ({
                          ...variant,
                          prompt: "hand-edited",
                          candidates: ["https://example.com/a.png"],
                          imageUrl: "https://example.com/a.png",
                      })),
                  }
                : item,
        );
        const kept = syncAssetsFromBreakdown(breakdown, locked, DEFAULT_STYLE, {
            refreshUntouched: true,
        });
        expect(kept.find((item) => item.kind === "prop")?.prompt).toBe("hand-edited");
    });

    it("detects legacy wizard style tags", () => {
        expect(isLegacyProductionStyle(undefined)).toBe(true);
        expect(isLegacyProductionStyle("")).toBe(true);
        expect(isLegacyProductionStyle("现代 · 情感")).toBe(true);
        expect(isLegacyProductionStyle(DEFAULT_STYLE)).toBe(false);
        expect(isLegacyProductionStyle("手绘水彩，柔和色调，强调人物线条")).toBe(false);
    });

    it("detects migration when style was fixed but prompts still use wizard prefix", () => {
        const wrong = syncAssetsFromBreakdown(breakdown, [], "现代 · 情感");
        expect(
            needsCinematicPromptMigration({
                style: DEFAULT_STYLE,
                assets: wrong,
            }),
        ).toBe(true);

        const fixed = syncAssetsFromBreakdown(breakdown, wrong, DEFAULT_STYLE, {
            refreshUntouched: true,
        });
        expect(
            needsCinematicPromptMigration({
                style: DEFAULT_STYLE,
                assets: fixed,
            }),
        ).toBe(false);
    });

    it("rebuilds overseas English sheet prompts onto the 16:9 Chinese template", () => {
        const first = syncAssetsFromBreakdown(breakdown, [], DEFAULT_STYLE);
        const english = first.map((item) =>
            item.kind === "character"
                ? {
                      ...item,
                      ratio: "9:16",
                      prompt: "Full-body front character reference, 9:16, photorealistic live-action still",
                      imageUrl: "https://cdn/old.png",
                      variants: item.variants?.map((variant) => ({
                          ...variant,
                          prompt: "Full-body front character reference, 9:16, photorealistic live-action still",
                          imageUrl: "https://cdn/old.png",
                          candidates: ["https://cdn/old.png"],
                      })),
                  }
                : item,
        );
        expect(needsCinematicPromptMigration({ style: DEFAULT_STYLE, assets: english })).toBe(true);
        const hydrated = hydrateProductionAssets({
            assets: english,
            breakdown,
            style: DEFAULT_STYLE,
        });
        const character = hydrated.find((item) => item.kind === "character");
        expect(character?.ratio).toBe("16:9");
        expect(character?.prompt).toContain("角色设定图：苏云");
        expect(character?.prompt).toContain("四视图定妆（一张脸部细节图加三个全身三视图）");
        expect(character?.prompt).not.toContain("Full-body");
        expect(character?.imageUrl).toBe("https://cdn/old.png");
    });

    it("does not treat a user-chosen 9:16 Chinese sheet as a format migration", () => {
        const first = syncAssetsFromBreakdown(breakdown, [], DEFAULT_STYLE);
        const portrait = first.map((item) => ({
            ...item,
            ratio: "9:16",
            prompt: item.prompt.replaceAll("横屏16:9", "竖屏9:16"),
            variants: item.variants?.map((variant) => ({
                ...variant,
                prompt: variant.prompt.replaceAll("横屏16:9", "竖屏9:16"),
            })),
        }));
        expect(needsCinematicPromptMigration({ style: DEFAULT_STYLE, assets: portrait })).toBe(false);
    });
});
