import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(rel: string) {
    return fs.readFileSync(path.join(root, rel), "utf8");
}

describe("regression: drag-drop / MIME contracts", () => {
    it("accepts image/video/audio drops on the project canvas", () => {
        const project = read("src/features/canvas/pages/canvas/project.tsx");
        expect(project).toContain(
            'accept="image/*,video/*,audio/mpeg,audio/wav,audio/x-wav,.mp3,.wav"',
        );
        expect(project).toContain('t("canvas.projectPage.unsupportedFiles")');
        expect(project).toContain('t("canvas.projectPage.unsupportedFilesIgnored")');

        const zh = read("src/features/canvas/i18n/locales/zh-CN.ts");
        const en = read("src/features/canvas/i18n/locales/en-US.ts");
        expect(zh).toContain("unsupportedFiles");
        expect(zh).toContain("unsupportedFilesIgnored");
        expect(en).toContain("unsupportedFiles");
        expect(en).toContain("unsupportedFilesIgnored");
    });

    it("canonicalizes common MIME aliases for object storage uploads", () => {
        const storage = read("src/features/canvas/services/object-storage.ts");
        expect(storage).toContain("function canonicalizeContentType");
        expect(storage).toContain("case 'image/jpg'");
        expect(storage).toContain("case 'audio/mpeg3'");
        expect(storage).toContain("return 'image/jpeg'");
        expect(storage).toContain("return 'audio/mpeg'");
    });
});
