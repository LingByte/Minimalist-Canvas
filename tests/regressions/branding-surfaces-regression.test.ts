import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(rel: string) {
    return fs.readFileSync(path.join(root, rel), "utf8");
}

describe("regression: branding surfaces", () => {
    it("keeps shell / desktop product name as Minimalist Canvas", () => {
        expect(read("index.html")).toContain("<title>Minimalist Canvas</title>");
        const tauri = JSON.parse(read("src-tauri/tauri.conf.json"));
        expect(tauri.productName).toBe("Minimalist Canvas");
        expect(tauri.identifier).toBe("com.lingbyte.minimalist-canvas");
        expect(tauri.app.windows[0].title).toBe("Minimalist Canvas");
        expect(read("src-tauri/Cargo.toml")).toContain('description = "Minimalist Canvas - desktop creative studio"');
        expect(JSON.parse(read("package.json")).name).toBe("minimalist-canvas");
    });

    it("ships bilingual product naming across locales and defaults", () => {
        const zh = read("src/features/canvas/i18n/locales/zh-CN.ts");
        const en = read("src/features/canvas/i18n/locales/en-US.ts");
        expect(zh).toContain('productName: "至简画布"');
        expect(zh).toContain('defaultProjectName: "至简画布"');
        expect(zh).toContain('textPlaceholder: "例如 至简画布"');
        expect(en).toContain('productName: "Minimalist Canvas"');
        expect(en).toContain('defaultProjectName: "Minimalist Canvas"');
        expect(read("src/features/canvas/stores/use-watermark-store.ts")).toContain('text: "至简画布"');
        expect(read("src/features/canvas/services/api/prompt-source-presets.ts")).toContain('name: "至简画布模板"');
        expect(read("src/features/canvas/pages/home/aeris-landing.tsx")).toContain(
            'label: zh ? "至简画布" : "Minimalist Canvas"',
        );
    });

    it("names release artifacts Minimalist Canvas", () => {
        const workflow = read(".github/workflows/release.yml");
        expect(workflow).toContain('--title "Minimalist Canvas ${tag}"');
        expect(workflow).toContain("releaseName: Minimalist Canvas v__VERSION__");
    });
});
