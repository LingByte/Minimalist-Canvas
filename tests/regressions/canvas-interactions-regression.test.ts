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

    it("localizes drop-import and open-folder copy as projects", () => {
        const zh = read("src/features/canvas/i18n/locales/zh-CN.ts");
        expect(zh).toContain('dropImportHint: "支持导出的 .zip 项目包"');
        expect(zh).toContain('openFolder: "打开项目文件夹"');
        expect(zh).toContain('projects: "我的项目"');
        expect(zh).toContain('libraryCount: "共 {{count}} 个项目"');
        const en = read("src/features/canvas/i18n/locales/en-US.ts");
        expect(en).toContain('dropImportHint: "Accepts exported .zip project packages"');
        expect(en).toContain('openFolder: "Open project folder"');
        expect(en).toContain('projects: "My Projects"');
    });

    it("scaffolds .git README and .minimalist on project create", () => {
        const scaffold = read("src/features/canvas/lib/project-scaffold.ts");
        expect(scaffold).toContain('MINIMALIST_DIR = ".minimalist"');
        expect(scaffold).toContain("skills/humanizer-chinese/SKILL.md");
        expect(scaffold).toContain("skills/aigc-check/SKILL.md");
        expect(scaffold).toContain("skills/novel-continuity/SKILL.md");
        expect(scaffold).toContain("skills/novel-continuity/references/state-projection.md");
        expect(scaffold).toContain("skills/novel-continuity/references/hook-ledger.md");
        expect(scaffold).toContain("characters/README.md");
        expect(scaffold).toContain("characters/_template.md");
        expect(scaffold).toContain("volumes/volume-01.md");
        expect(scaffold).toContain("current-state.md");
        expect(scaffold).toContain("outline.md");
        expect(scaffold).toContain("story-graph.json");
        expect(scaffold).toContain('kind: "novel"');
        expect(scaffold).toContain('kind: "video"');
        expect(scaffold).toContain("storyboard.md");
        // Nested dotfile under `.minimalist` is denied by Tauri fs scope and used to abort skill writes.
        expect(scaffold).not.toContain('"aigc/.gitkeep"');

        const fsStore = read("src/features/canvas/services/fs-store.ts");
        expect(fsStore).toContain("ensureMinimalistProjectWorkspace");
        expect(fsStore).toContain('Command.create("git", ["init", "-b", "main"]');
        expect(fsStore).toContain("scaffold write failed");

        const caps = read("src-tauri/capabilities/default.json");
        expect(caps).toContain('"name": "git"');
        expect(caps).toContain('"**/.*/**/.*"');

        const ledger = read("src/features/canvas/lib/creative-harness/ledger-ensure.ts");
        expect(ledger).toContain("skills/novel-continuity/SKILL.md");
        expect(ledger).toContain("skills/humanizer-chinese/SKILL.md");
        expect(ledger).toContain("skills/aigc-check/SKILL.md");

        expect(fs.existsSync(path.join(root, "skills/humanizer-chinese/SKILL.md"))).toBe(true);
        expect(fs.existsSync(path.join(root, "skills/aigc-check/SKILL.md"))).toBe(true);
        expect(fs.existsSync(path.join(root, "skills/novel-continuity/SKILL.md"))).toBe(true);

        const home = read("src/features/canvas/pages/canvas/index.tsx");
        expect(home).toContain("ensureMinimalistProjectWorkspace");
        expect(home).toContain("createKind");
        const project = read("src/features/canvas/pages/canvas/project.tsx");
        expect(project).toContain("ensureMinimalistProjectWorkspace");

        const preview = read("src/features/canvas/components/project/project-file-preview.tsx");
        expect(preview).toContain("@uiw/react-codemirror");
        expect(preview).toContain("data-panel=\"preview\"");
        expect(preview).toContain("togglePreview");
    });

    it("embeds non-empty project skill markdown into scaffold templates", async () => {
        const { minimalistScaffoldFiles } = await import("../../src/features/canvas/lib/project-scaffold");
        const novel = minimalistScaffoldFiles("Demo Novel", "novel");
        for (const key of [
            "skills/novel-continuity/SKILL.md",
            "skills/novel-continuity/references/state-projection.md",
            "skills/novel-continuity/references/hook-ledger.md",
            "skills/novel-continuity/references/volume-and-roster.md",
            "skills/humanizer-chinese/SKILL.md",
            "skills/aigc-check/SKILL.md",
            "characters/README.md",
        ] as const) {
            expect(typeof novel[key]).toBe("string");
            expect(novel[key]!.trim().length).toBeGreaterThan(20);
        }
        expect(fs.existsSync(path.join(root, "skills/bundled/longform-writing/references/foundation-design.md"))).toBe(true);
        expect(novel).not.toHaveProperty("aigc/.gitkeep");

        const video = minimalistScaffoldFiles("Demo Video", "video");
        expect(typeof video["skills/humanizer-chinese/SKILL.md"]).toBe("string");
        expect(video["skills/humanizer-chinese/SKILL.md"]!.trim().length).toBeGreaterThan(20);
        expect(typeof video["skills/aigc-check/SKILL.md"]).toBe("string");
        expect(video["skills/aigc-check/SKILL.md"]!.trim().length).toBeGreaterThan(20);
    });
});
