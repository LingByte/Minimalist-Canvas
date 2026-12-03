import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { SKILL_SLOTS } from "@canvas/lib/skill-slots/types";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(rel: string) {
    return fs.readFileSync(path.join(root, rel), "utf8");
}

describe("regression: skill bindings", () => {
    it("keeps FM slot ids", () => {
        expect(SKILL_SLOTS.map((item) => item.slot)).toEqual([
            "original.outline",
            "flova.image",
            "original.episodes",
            "adapt.convert",
            "storyboard",
            "asset.breakdown",
        ]);
    });

    it("wires config tab and consumers", () => {
        const store = read("src/features/canvas/stores/use-config-store.ts");
        expect(store).toContain('"skill-bindings"');

        const modal = read("src/features/canvas/components/layout/app-config-modal.tsx");
        expect(modal).toContain("ConfigSkillBindings");
        expect(modal).toContain("skill-bindings");

        const create = read("src/features/canvas/pages/scripts/original-create.tsx");
        expect(create).toContain("original.outline");
        expect(create).toContain("original.episodes");
        expect(create).not.toContain("ScriptSkillsPicker");

        const ai = read("src/features/canvas/pages/scripts/script-ai-produce-modal.tsx");
        expect(ai).toContain("resolveBoundSkills");
        expect(ai).not.toContain("ScriptSkillsPicker");

        const assets = read("src/features/canvas/pages/production/assets-panel.tsx");
        expect(assets).toContain("asset.breakdown");

        const board = read("src/features/canvas/pages/production/storyboard-panel.tsx");
        expect(board).toContain('"storyboard"');
    });

    it("keeps zh/en skillBindings keys", () => {
        const zh = read("src/features/canvas/i18n/locales/zh-CN.ts");
        const en = read("src/features/canvas/i18n/locales/en-US.ts");
        for (const locale of [zh, en]) {
            expect(locale).toContain("skillBindings:");
            expect(locale).toContain("originalOutline:");
            expect(locale).toContain("assetBreakdown:");
            expect(locale).toContain("openSkillBindings:");
        }
    });
});
