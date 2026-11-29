import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(rel: string) {
    return fs.readFileSync(path.join(root, rel), "utf8");
}

describe("regression: canvas list / project interactions", () => {
    it("imports only zip packages on the canvas library drop target", () => {
        const page = read("src/features/canvas/pages/canvas/index.tsx");
        expect(page).toContain("function zipFilesFromList");
        expect(page).toContain('.endsWith(".zip")');
        expect(page).toContain("application/zip");
        expect(page).toContain("application/x-zip-compressed");
        expect(page).toContain('t("canvas.dropImport")');
        expect(page).toContain('t("canvas.dropImportHint")');
        expect(page).toContain("hydrated && cloudSynced");
    });

    it("opens canvas workspace folders from list + project on desktop", () => {
        const fsStore = read("src/features/canvas/services/fs-store.ts");
        expect(fsStore).toContain("export async function openCanvasWorkspaceFolder");
        expect(fsStore).toContain("canvasWorkspaceDir");

        const card = read("src/features/canvas/components/canvas/canvas-project-card.tsx");
        expect(card).toContain("openCanvasWorkspaceFolder(project.id)");
        expect(card).toContain('t("canvas.openFolder")');
        expect(card).toContain("isTauri()");

        const project = read("src/features/canvas/pages/canvas/project.tsx");
        expect(project).toContain("openCanvasWorkspaceFolder(projectId)");
        expect(project).toContain("unsupportedFiles");
    });

    it("localizes drop-import and open-folder copy", () => {
        const zh = read("src/features/canvas/i18n/locales/zh-CN.ts");
        expect(zh).toContain('dropImportHint: "支持导出的 .zip 画布包"');
        expect(zh).toContain('openFolder: "打开画布文件夹"');
        const en = read("src/features/canvas/i18n/locales/en-US.ts");
        expect(en).toContain('dropImportHint: "Accepts exported .zip canvas packages"');
        expect(en).toContain('openFolder: "Open canvas folder"');
    });
});
