import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
    BUILTIN_PROMPT_SOURCE_ID,
    BUILTIN_PROMPT_SOURCE_URL,
} from "@canvas/services/api/builtin-prompt-templates";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(rel: string) {
    return fs.readFileSync(path.join(root, rel), "utf8");
}

describe("regression: prompt library surface", () => {
    it("keeps builtin prompt source ids stable", () => {
        expect(BUILTIN_PROMPT_SOURCE_ID).toBe("minimalist-canvas-templates");
        expect(BUILTIN_PROMPT_SOURCE_URL).toBe("builtin://templates");
        const presets = read("src/features/canvas/services/api/prompt-source-presets.ts");
        expect(presets).toContain("BUILTIN_PROMPT_SOURCE_ID");
        expect(presets).toContain('name: "至简画布模板"');
    });

    it("wires CanvasPromptLibrary into node prompt UX", () => {
        const library = read("src/features/canvas/components/canvas/canvas-prompt-library.tsx");
        expect(library).toContain("export function CanvasPromptLibrary");
        expect(library).toContain("PromptSelectDialog");
        expect(library).toContain('t("navigation.prompts")');

        const panel = read("src/features/canvas/components/canvas/canvas-node-prompt-panel.tsx");
        expect(panel).toContain("<CanvasPromptLibrary onSelect={updatePrompt} />");

        const dialog = read("src/features/canvas/components/prompts/prompt-select-dialog.tsx");
        expect(dialog).toContain('t("prompts.library")');
        expect(dialog).toContain("data-canvas-no-zoom");
    });

    it("localizes prompt library entry points", () => {
        const zh = read("src/features/canvas/i18n/locales/zh-CN.ts");
        const en = read("src/features/canvas/i18n/locales/en-US.ts");
        expect(zh).toContain('library: "提示词库"');
        expect(zh).toContain('prompts: "提示词"');
        expect(en).toContain('library: "Prompt Library"');
    });
});
