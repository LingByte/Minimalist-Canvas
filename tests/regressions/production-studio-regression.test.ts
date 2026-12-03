import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { navigationTools } from "@canvas/constant/navigation-tools";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(rel: string) {
    return fs.readFileSync(path.join(root, rel), "utf8");
}

describe("regression: production studio", () => {
    it("registers production nav slug", () => {
        const tool = navigationTools.find((item) => item.slug === "production");
        expect(tool?.group).toBe("library");
        expect(tool?.matchSlugs).toContain("production");
    });

    it("wires production routes and script CTA", () => {
        const router = read("src/features/canvas/router.tsx");
        expect(router).toContain('path: "production"');
        expect(router).toContain('path: "production/:scriptId"');
        expect(router).toContain('from "@canvas/pages/production"');
        expect(router).toContain('from "@canvas/pages/production/editor"');

        const editor = read("src/features/canvas/pages/scripts/editor.tsx");
        expect(editor).toContain("openProduction");
        expect(editor).toContain("/production/");
    });

    it("keeps zh/en productionStudio keys", () => {
        const zh = read("src/features/canvas/i18n/locales/zh-CN.ts");
        const en = read("src/features/canvas/i18n/locales/en-US.ts");
        for (const locale of [zh, en]) {
            expect(locale).toContain("productionStudio:");
            expect(locale).toContain("production:");
            expect(locale).toContain("openProduction:");
            expect(locale).toContain("runBreakdown:");
            expect(locale).toContain("generateVideo:");
        }
    });

    it("ships local production lib without FM autofill API", () => {
        const generation = read("src/features/canvas/lib/production/generation.ts");
        expect(generation).toContain("submitShotVideo");
        expect(generation).toContain("checkShotVideo");
        expect(generation).not.toContain("autofill");

        const repo = read("src/features/canvas/lib/production/repository.ts");
        expect(repo).toContain('STORE_NAME = "script-production"');
        expect(repo).toContain("kvStore(STORE_NAME)");

        const breakdown = read("src/features/canvas/lib/production/breakdown.ts");
        expect(breakdown).toContain("runScriptBreakdown");
    });

    it("keeps asset image jobs durable across editor unmount", () => {
        const jobs = read("src/features/canvas/stores/use-production-jobs-store.ts");
        expect(jobs).toContain("enqueueAssetImage");
        expect(jobs).toContain("patchProductionAssetImage");

        const patch = read("src/features/canvas/lib/production/patch-production.ts");
        expect(patch).toContain("patchProductionAssetImage");
        expect(patch).toContain("enqueueProductionWrite");
        expect(patch).toContain("commitLive");

        const queue = read("src/features/canvas/lib/production/write-queue.ts");
        expect(queue).toContain("enqueueProductionWrite");

        const assets = read("src/features/canvas/pages/production/assets-panel.tsx");
        expect(assets).toContain("enqueueAssetImage");
        expect(assets).not.toContain("generateAssetImage({");

        const editor = read("src/features/canvas/pages/production/editor.tsx");
        expect(editor).toContain("useShallow");
        expect(editor).toContain("runningKeys");

        const store = read("src/features/canvas/stores/use-production-store.ts");
        expect(store).toContain("flushAndReset");
        expect(store).toContain("persistNow");
        expect(store).toContain("commitLive");
        expect(store).toContain("enqueueProductionWrite");
    });

    it("wires assemble ffmpeg export and media video fallback", () => {
        const assemble = read("src/features/canvas/pages/production/assemble-panel.tsx");
        expect(assemble).toContain("exportAssembledVideo");
        expect(assemble).toContain("exportFilm");

        const exportLib = read("src/features/canvas/lib/production/assemble-export.ts");
        expect(exportLib).toContain('invoke<string>("ffmpeg_ensure")');
        expect(exportLib).toContain('invoke<string>("ffmpeg_concat"');

        const rust = read("src-tauri/src/ffmpeg.rs");
        expect(rust).toContain("ffmpeg_ensure");
        expect(rust).toContain("ffmpeg_concat");
        expect(rust).toContain("libx264");

        const storyboard = read("src/features/canvas/pages/production/storyboard-panel.tsx");
        expect(storyboard).toContain("videoSubmitted");
        expect(storyboard).toContain("videoPolling");
        expect(storyboard).toContain("videoJobs");

        const video = read("src/features/canvas/services/api/video.ts");
        expect(video).toContain('"/media/generate"');
        expect(video).toContain('"/media/status"');
        expect(video).toContain("shouldFallbackToMediaVideoApi");
        expect(video).toContain("isVideoTaskNotFoundMessage");
    });
});
