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
            expect(locale).toContain("drawAll:");
            expect(locale).toContain("generateVideo:");
            expect(locale).toContain("planAll:");
            expect(locale).toContain("setShotCounts:");
            expect(locale).toContain("autofillBatch:");
            expect(locale).toContain("openFolder:");
            expect(locale).toContain("openProductionsFolder:");
            expect(locale).toContain("localMissingRemoteStatus:");
            expect(locale).toContain("missingSheet:");
            expect(locale).not.toContain("folderHint:");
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
        expect(breakdown).toContain("retryBreakdownBatch");
        expect(breakdown).toContain("BREAKDOWN_MAX_ATTEMPTS");

        const imageApi = read("src/features/canvas/services/api/image.ts");
        expect(imageApi).toContain("apiFetch(aiApiUrl(config, \"/chat/completions\")");
        expect(imageApi).toContain("streamInterrupted");
        const desktopFetch = read("src/features/canvas/services/api/desktop-fetch.ts");
        expect(desktopFetch).toContain("@tauri-apps/plugin-http");

        const variants = read("src/features/canvas/lib/production/asset-variants.ts");
        expect(variants).toContain("buildSceneAssetFromGroup");
        expect(variants).toContain("day");
        expect(variants).toContain("night");

        const batch = read("src/features/canvas/lib/production/asset-image-batch.ts");
        expect(batch).toContain("ASSET_IMAGE_BATCH_CONCURRENCY = 5");
        expect(batch).toContain("ASSET_IMAGE_START_INTERVAL_MS = 450");
    });

    it("keeps asset image jobs durable across editor unmount", () => {
        const jobs = read("src/features/canvas/stores/use-production-jobs-store.ts");
        expect(jobs).toContain("enqueueAssetImage");
        expect(jobs).toContain("runAssetImageBatch");
        expect(jobs).toContain("productionAssetImageGate");
        expect(jobs).toContain("patchProductionAssetImage");

        const patch = read("src/features/canvas/lib/production/patch-production.ts");
        expect(patch).toContain("patchProductionAssetImage");
        expect(patch).toContain("enqueueProductionWrite");
        expect(patch).toContain("commitLive");

        const queue = read("src/features/canvas/lib/production/write-queue.ts");
        expect(queue).toContain("enqueueProductionWrite");

        const assets = read("src/features/canvas/pages/production/assets-panel.tsx");
        expect(assets).toContain("enqueueAssetImage");
        expect(assets).toContain("runAssetImageBatch");
        expect(assets).toContain("productionStudio.assets.drawAll");
        expect(assets).not.toContain("generateAssetImage({");
        expect(assets).toContain("productionStudio.assets.counts");
        expect(assets).toContain("generateAllPlates");
        expect(assets).toContain("removeVariantCandidate");
        expect(assets).toContain("pruneVariantCandidates");
        expect(assets).toContain("productionStudio.assets.clearCandidates");

        const editor = read("src/features/canvas/pages/production/editor.tsx");
        expect(editor).toContain("useShallow");
        expect(editor).toContain("runningKeys");

        const store = read("src/features/canvas/stores/use-production-store.ts");
        expect(store).toContain("flushAndReset");
        expect(store).toContain("persistNow");
        expect(store).toContain("commitLive");
        expect(store).toContain("enqueueProductionWrite");
        expect(store).toContain("state: null");

        const repository = read("src/features/canvas/lib/production/repository.ts");
        expect(repository).toContain("productionStateHasContent");
        expect(repository).toContain("production record unreadable");
        expect(repository).toContain("syncProductionFolder");

        const folder = read("src/features/canvas/lib/production/production-folder.ts");
        expect(folder).toContain('PRODUCTIONS_DIR = "productions"');
        expect(folder).toContain("productionFolderName");
        expect(folder).toContain("资产/人物");
        expect(folder).toContain("分镜/第");
        expect(folder).toContain("openProductionFolder");
        expect(editor).toContain("openProductionFolder");
        expect(editor).toContain("productionStudio.openFolder");
        expect(folder).toContain("openProductionsFolder");

        const list = read("src/features/canvas/pages/production/index.tsx");
        expect(list).toContain("openProductionsFolder");
        expect(list).toContain("openProductionFolder");
        expect(list).toContain("productionStudio.openProductionsFolder");
        expect(list).toContain("productionStudio.openFolder");
        expect(list).not.toContain("productionStudio.folderHint");

        const media = read("src/features/canvas/pages/production/production-media.tsx");
        expect(media).toContain("explainProductionImageFailure");
        expect(media).toContain("productionStudio.media.localMissing");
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
        expect(storyboard).toContain("planAllEpisodes");
        expect(storyboard).toContain("runStoryboardPlan");
        expect(storyboard).toContain("setShotCounts");
        expect(storyboard).toContain("runVideoAutofill");
        expect(storyboard).toContain("shotImageReferences");
        expect(storyboard).toContain("missingSheet");
        expect(storyboard).toContain("uploadShotReferenceImages");
        expect(storyboard).toContain("productionStudio.storyboard.characters");
        expect(storyboard).toContain("bindShotAssets");
        expect(storyboard).not.toContain("maxShots || 8");

        const assetsPanel = read("src/features/canvas/pages/production/assets-panel.tsx");
        expect(assetsPanel).toContain("uploadPlateImages");
        expect(assetsPanel).toContain("productionStudio.assets.uploadImage");

        const editor = read("src/features/canvas/pages/production/editor.tsx");
        expect(editor).toContain("drawAllProgress");
        expect(editor).not.toContain("drawAllBackground");
        expect(editor).toContain("imageBatch?.status === \"running\"");

        const prompts = read("src/features/canvas/lib/production/prompts.ts");
        expect(prompts).toContain("including plates that have not been drawn yet");
        expect(prompts).toContain("const named = assets.filter((asset) => asset.name?.trim())");
        expect(prompts).not.toContain("resolvedAssetImageUrl(asset) && asset.name?.trim()");

        const shots = read("src/features/canvas/lib/production/storyboard-shots.ts");
        expect(shots).toContain("DEFAULT_EPISODE_MAX_SHOTS = 2");

        const plan = read("src/features/canvas/lib/production/storyboard-plan.ts");
        expect(plan).toContain("episodeMaxShots");
        expect(plan).toContain("STORYBOARD_PLAN_MAX_ATTEMPTS");

        const jobs = read("src/features/canvas/stores/use-production-storyboard-jobs-store.ts");
        expect(jobs).toContain("runStoryboardPlan");
        expect(jobs).toContain("runVideoAutofill");
        expect(jobs).toContain("ensureVideoPolling");
        expect(jobs).toContain("patchProductionState");

        const video = read("src/features/canvas/services/api/video.ts");
        expect(video).toContain('"/media/generate"');
        expect(video).toContain('"/media/status"');
        expect(video).toContain("shouldFallbackToMediaVideoApi");
        expect(video).toContain("isVideoTaskNotFoundMessage");
    });
});
