import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("branding contract", () => {
    it("uses 至简画布 / Minimalist Canvas in locale product titles", () => {
        const zh = fs.readFileSync(path.join(root, "src/features/canvas/i18n/locales/zh-CN.ts"), "utf8");
        const en = fs.readFileSync(path.join(root, "src/features/canvas/i18n/locales/en-US.ts"), "utf8");
        expect(zh).toContain('title: "至简画布"');
        expect(zh).not.toContain("无限画布");
        expect(en).toContain('title: "Minimalist Canvas"');
        expect(en).not.toContain("Infinite Canvas");
    });

    it("points feature aliases at src/features/canvas", () => {
        const rsbuild = fs.readFileSync(path.join(root, "rsbuild.config.ts"), "utf8");
        const tsconfig = fs.readFileSync(path.join(root, "tsconfig.json"), "utf8");
        expect(rsbuild).toContain("src/features/canvas");
        expect(rsbuild).not.toContain("src/features/infinite-canvas");
        expect(tsconfig).toContain("./src/features/canvas/*");
        expect(tsconfig).not.toContain("infinite-canvas");
    });
});
