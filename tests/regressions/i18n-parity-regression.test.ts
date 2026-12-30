import { describe, expect, it } from "vitest";

import { navigationTools } from "@canvas/constant/navigation-tools";
import en from "@canvas/i18n/locales/en-US";
import zh from "@canvas/i18n/locales/zh-CN";

function leafKeys(value: unknown, prefix = ""): string[] {
    if (!value || typeof value !== "object" || Array.isArray(value)) return prefix ? [prefix] : [];
    return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) => {
        const next = prefix ? `${prefix}.${key}` : key;
        if (child && typeof child === "object" && !Array.isArray(child)) return leafKeys(child, next);
        return [next];
    });
}

describe("regression: zh/en i18n parity", () => {
    it("keeps navigation tool labels in both locales", () => {
        const slugs = new Set<string>(["config", "video"]);
        for (const tool of navigationTools) {
            slugs.add(tool.slug);
            for (const match of tool.matchSlugs ?? []) slugs.add(match);
        }
        for (const slug of slugs) {
            expect((zh as { navigation: Record<string, unknown> }).navigation[slug], `zh navigation.${slug}`).toBeTruthy();
            expect((en as { navigation: Record<string, unknown> }).navigation[slug], `en navigation.${slug}`).toBeTruthy();
        }
        expect((zh as { navigation: { groups: Record<string, string> } }).navigation.groups.create).toBeTruthy();
        expect((en as { navigation: { groups: Record<string, string> } }).navigation.groups.create).toBeTruthy();
    });

    it("keeps home + watermark leaf keys in parity", () => {
        const homeZh = leafKeys((zh as { home: unknown }).home, "home");
        const homeEn = new Set(leafKeys((en as { home: unknown }).home, "home"));
        for (const key of homeZh) {
            expect(homeEn.has(key), `missing en ${key}`).toBe(true);
        }

        const wmZh = leafKeys((zh as { watermark: unknown }).watermark, "watermark");
        const wmEn = new Set(leafKeys((en as { watermark: unknown }).watermark, "watermark"));
        for (const key of wmZh) {
            expect(wmEn.has(key), `missing en ${key}`).toBe(true);
        }

        const studioZh = leafKeys((zh as { productionStudio: unknown }).productionStudio, "productionStudio");
        const studioEn = new Set(leafKeys((en as { productionStudio: unknown }).productionStudio, "productionStudio"));
        for (const key of studioZh) {
            expect(studioEn.has(key), `missing en ${key}`).toBe(true);
        }
        for (const key of studioEn) {
            expect(studioZh.includes(key), `missing zh ${key}`).toBe(true);
        }

        for (const key of [
            "home.productName",
            "home.aerisTagline",
            "home.enterCanvas",
            "watermark.title",
            "watermark.downloaded",
            "watermark.applyFailed",
        ]) {
            expect(homeZh.concat(wmZh)).toContain(key);
        }
    });
});
