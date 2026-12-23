import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { navigationTools } from "@canvas/constant/navigation-tools";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(rel: string) {
    return fs.readFileSync(path.join(root, rel), "utf8");
}

describe("regression: scripts library", () => {
    it("registers scripts nav slug in the library group", () => {
        const scripts = navigationTools.find((tool) => tool.slug === "scripts");
        expect(scripts?.group).toBe("library");
        expect(navigationTools.map((tool) => tool.slug)).toContain("scripts");
    });

    it("wires router pages and novels import entry", () => {
        const router = read("src/features/canvas/router.tsx");
        expect(router).toContain('path: "scripts"');
        expect(router).toContain('path: "scripts/original"');
        expect(router).toContain('path: "scripts/original/create"');
        expect(router).toContain('path: "scripts/:id"');
        expect(router).toContain('from "@canvas/pages/scripts"');
        expect(router).toContain('from "@canvas/pages/scripts/editor"');
        expect(router).toContain('from "@canvas/pages/scripts/original-wizard"');

        const novels = read("src/features/canvas/pages/novels/index.tsx");
        expect(novels).toContain("onImportToScript");
        expect(novels).toContain("loadNovelAdaptSource");
        expect(novels).toContain("workspaceFromNovelAdapt");
        expect(novels).toContain("NovelAdaptSetupModal");
        expect(novels).toContain('navigate(`/scripts/${record.id}`)');
    });

    it("keeps zh/en scriptsLibrary + skills hide keys", () => {
        const zh = read("src/features/canvas/i18n/locales/zh-CN.ts");
        const en = read("src/features/canvas/i18n/locales/en-US.ts");
        for (const locale of [zh, en]) {
            expect(locale).toContain("scriptsLibrary:");
            expect(locale).toContain("newBlank:");
            expect(locale).toContain("newOriginal:");
            expect(locale).toContain("aiTitle:");
            expect(locale).toContain("aiSkills:");
            expect(locale).toContain("wizard:");
            expect(locale).toContain("aiSkillsSearch:");
            expect(locale).toContain("fromNovel:");
            expect(locale).toContain("episodes:");
            expect(locale).toContain("importedEpisodes:");
            expect(locale).toContain('scripts: "');
            expect(locale).toContain("hide:");
            expect(locale).toContain("showHidden:");
            expect(locale).toContain("importToScript:");
            expect(locale).toContain("original:");
        }
    });

    it("wires AI produce helper and original wizard", () => {
        const types = read("src/features/canvas/lib/scripts/types.ts");
        expect(types).toContain('"original"');
        expect(types).toContain("ScriptAiMode");
        expect(types).toContain("workspaceFromOriginalDraft");

        const generate = read("src/features/canvas/lib/scripts/generate-script.ts");
        expect(generate).toContain("generateScriptText");
        expect(generate).toContain("generateScriptOutline");
        expect(generate).toContain("generateScriptEpisodeBatch");
        expect(generate).toContain("generateScriptMeta");
        expect(generate).toContain("mergeGeneratedContent");

        const prompts = read("src/features/canvas/lib/scripts/prompts.ts");
        expect(prompts).toContain("outlinePrompt");
        expect(prompts).toContain("episodesPrompt");
        expect(prompts).toContain("EPISODE_BATCH_SIZE");

        const catalog = read("src/features/canvas/lib/scripts/catalog-tags.ts");
        expect(catalog).toContain("SCRIPT_CATALOG");
        expect(catalog).toContain("EPISODES_BY_LENGTH");

        const wizard = read("src/features/canvas/pages/scripts/original-wizard.tsx");
        expect(wizard).toContain("SCRIPT_CATALOG");
        expect(wizard).toContain("saveOriginalBootstrap");
        expect(wizard).toContain("mc-choice-chip");
        expect(wizard).toContain("mc-step-nav");

        const create = read("src/features/canvas/pages/scripts/original-create.tsx");
        expect(create).toContain("ModelPicker");
        expect(create).toContain("generateScriptMeta");
        expect(create).toContain("peekOriginalBootstrap");
        expect(create).toContain("clearOriginalBootstrap");
        expect(create).toContain("ScriptEpisodeWorkspace");
        expect(create).toContain("write:");

        const editor = read("src/features/canvas/pages/scripts/editor.tsx");
        expect(editor).toContain("ScriptEpisodeWorkspace");

        const index = read("src/features/canvas/pages/scripts/index.tsx");
        expect(index).toContain("splitImportedScreenplay");
        expect(index).toContain("loadNovelAdaptSource");
        expect(index).toContain("workspaceFromNovelAdapt");
        expect(index).toContain("NovelAdaptSetupModal");
        expect(editor).toContain("generateAdaptOutline");
        expect(editor).toContain("generateAdaptEpisodeBatch");
        expect(generate).toContain("adaptOutlinePrompt");
        expect(generate).toContain("isAdaptScript");
        expect(index).toContain("scriptsLibrary.importMenu");
        expect(index).toContain("scriptsLibrary.clearFilters");
        expect(index).toContain("sourceFilter");

        const importLib = read("src/features/canvas/lib/scripts/import-screenplay.ts");
        expect(importLib).toContain("normalizeScreenplayLineBreaks");
        expect(importLib).toContain("splitImportedScreenplay");

        // Desktop Tauri loads src/styles/globals.css (not the canvas copy alone).
        const desktopCss = read("src/styles/globals.css");
        expect(desktopCss).toContain(".mc-choice-chip.is-active");
        expect(desktopCss).toContain(".dark .mc-choice-chip.is-active");
        expect(desktopCss).toContain(".mc-step-nav.is-active");
        expect(desktopCss).toContain(".mc-episode-nav-item.is-active");
        expect(desktopCss).toContain(".dark .mc-episode-nav-item.is-active");
        expect(desktopCss).toContain("color: #fafaf9 !important");

        const modal = read("src/features/canvas/pages/scripts/script-ai-produce-modal.tsx");
        expect(modal).toContain("ModelPicker");
        expect(modal).toContain("skillNames");
    });
});
