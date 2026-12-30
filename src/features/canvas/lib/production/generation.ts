import { nanoid } from "nanoid";

import { buildGenerationConfig } from "@canvas/lib/canvas/canvas-generation-helpers";
import { requestEdit, requestGeneration } from "@canvas/services/api/image";
import {
    createVideoGenerationTask,
    isVideoTaskNotFoundMessage,
    pollVideoGenerationTask,
    VideoTaskCreateError,
    type VideoGenerationTask,
} from "@canvas/services/api/video";

/** Keep polling when the gateway briefly cannot see a just-created task id. */
const VIDEO_TASK_NOT_FOUND_GRACE_SECONDS = 180;
import {
    buildCanvasImageAssetConfig,
    buildCanvasVideoAssetConfig,
    syncProductionImageGenerationAsset,
    syncProductionVideoGenerationAsset,
} from "@canvas/services/generation-asset-sync";
import type { AiConfig } from "@canvas/stores/use-config-store";
import type { ReferenceImage } from "@canvas/types/image";

import { persistProductionImage, persistProductionVideo } from "./production-media";
import { productionClipSeconds, videoFrameSize } from "./prompts";
import type { EditAspect, ShotTake } from "./types";

export const ASSET_IMAGE_CONCURRENCY = 5;
export const VIDEO_JOB_DEADLINE_SECONDS = 60 * 60;

export class VideoJobError extends Error {}

export type VideoCheck = { status: "pending"; progress?: number } | { status: "done"; take: ShotTake };

function referenceImages(urls: string[]): ReferenceImage[] {
    return urls.filter(Boolean).map((url, index) => ({
        id: `ref-${index}`,
        name: `reference-${index + 1}`,
        type: "image/png",
        dataUrl: url,
        url,
    }));
}

function imageConfig(config: AiConfig, model: string) {
    return buildGenerationConfig({ ...config, imageModel: model, model }, undefined, "image");
}

function videoConfig(config: AiConfig, model: string, aspect: EditAspect, resolution?: string, seconds?: number) {
    const pixels = videoFrameSize(aspect, resolution).pixels;
    return buildGenerationConfig(
        {
            ...config,
            videoModel: model,
            model,
            videoSeconds: String(seconds || productionClipSeconds(model)),
            size: pixels,
            vquality: resolution === "1080p" ? "1080" : "720",
        },
        undefined,
        "video",
    );
}

async function ignoreLogError(task: () => Promise<void>) {
    try {
        await task();
    } catch {
        // Generation history must never block the production result.
    }
}

export function productionImageLogClientId(assetId: string) {
    return `production-image:${assetId}:${nanoid(8)}`;
}

export function productionVideoLogClientId(taskId: string) {
    return `production-video:${taskId.trim()}`;
}

/** Generate one candidate image for an asset and append a generation-history row. */
export async function generateAssetImage(params: {
    config: AiConfig;
    model: string;
    prompt: string;
    size?: string;
    references?: string[];
    signal?: AbortSignal;
    /** Stable-ish id for 生成记录; defaults to a fresh production id. */
    logClientId?: string;
    /** Short title shown in 生成记录 (usually the asset name). */
    logTitle?: string;
}): Promise<{ url: string; storageKey?: string; logClientId: string }> {
    const logClientId = params.logClientId?.trim() || productionImageLogClientId("asset");
    const size = params.size;
    const config = {
        ...imageConfig(params.config, params.model),
        count: "1",
        ...(size ? { size } : {}),
    };
    const refs = referenceImages(params.references || []);
    const logConfig = buildCanvasImageAssetConfig({
        size,
        mode: "production",
        count: 1,
        images: refs.map((item) => item.url).filter((url): url is string => Boolean(url)),
        ratio: size === "1024x1792" ? "9:16" : size === "1024x1024" ? "1:1" : "16:9",
    });

    try {
        const images =
            refs.length > 0
                ? await requestEdit(config, params.prompt, refs, undefined, { signal: params.signal })
                : await requestGeneration(config, params.prompt, { signal: params.signal });
        const first = images[0];
        const dataUrl = first?.dataUrl;
        if (!dataUrl) throw new Error("image generation returned no image");
        let url = dataUrl;
        let storageKey: string | undefined;
        try {
            const persisted = await persistProductionImage(dataUrl);
            url = persisted.url || dataUrl;
            storageKey = persisted.storageKey;
        } catch {
            // Keep the inline data URL when local save / cloud upload is unavailable.
        }
        await ignoreLogError(() =>
            syncProductionImageGenerationAsset({
                clientId: logClientId,
                title: params.logTitle,
                prompt: params.prompt,
                model: params.model,
                url,
                storageKey,
                config: logConfig,
            }),
        );
        return { url, storageKey, logClientId };
    } catch (error) {
        await ignoreLogError(() =>
            syncProductionImageGenerationAsset({
                clientId: logClientId,
                title: params.logTitle,
                prompt: params.prompt,
                model: params.model,
                config: logConfig,
            }),
        );
        throw error;
    }
}

export async function submitShotVideo(params: {
    config: AiConfig;
    model: string;
    prompt: string;
    references: string[];
    seconds: number;
    aspect: EditAspect;
    resolution?: "720p" | "1080p";
    logTitle?: string;
}): Promise<VideoGenerationTask> {
    const pixels = videoFrameSize(params.aspect, params.resolution).pixels;
    const logConfig = buildCanvasVideoAssetConfig({
        size: pixels,
        seconds: String(params.seconds),
        resolution: params.resolution,
        images: params.references.filter(Boolean),
    });
    try {
        const task = await createVideoGenerationTask(
            videoConfig(params.config, params.model, params.aspect, params.resolution, params.seconds),
            params.prompt,
            referenceImages(params.references),
        );
        await ignoreLogError(() =>
            syncProductionVideoGenerationAsset({
                clientId: productionVideoLogClientId(task.id),
                title: params.logTitle,
                prompt: params.prompt,
                model: params.model,
                taskId: task.id,
                status: "pending",
                config: logConfig,
            }),
        );
        return task;
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const taskId =
            error instanceof VideoTaskCreateError && error.taskId
                ? error.taskId
                : undefined;
        await ignoreLogError(() =>
            syncProductionVideoGenerationAsset({
                clientId: productionVideoLogClientId(taskId || `failed-${nanoid(8)}`),
                title: params.logTitle,
                prompt: params.prompt,
                model: params.model,
                taskId,
                status: "failed",
                error: message,
                config: logConfig,
            }),
        );
        throw error;
    }
}

export async function checkShotVideo(
    config: AiConfig,
    task: VideoGenerationTask,
    createdAt: number,
    aspect: EditAspect = "9:16",
    resolution?: "720p" | "1080p",
    log?: { title?: string; prompt?: string },
): Promise<VideoCheck> {
    const logClientId = productionVideoLogClientId(task.id);
    const pixels = videoFrameSize(aspect, resolution).pixels;
    const logConfig = buildCanvasVideoAssetConfig({
        size: pixels,
        resolution,
        seconds: String(productionClipSeconds(task.model)),
    });

    const state = await pollVideoGenerationTask(videoConfig(config, task.model, aspect, resolution), task, {
        signal: AbortSignal.timeout(30_000),
    });
    if (state.status === "failed") {
        const message = state.error?.trim() || "Video generation failed";
        const ageSeconds = Math.floor(Date.now() / 1000) - createdAt;
        if (isVideoTaskNotFoundMessage(message) && ageSeconds < VIDEO_TASK_NOT_FOUND_GRACE_SECONDS) {
            return { status: "pending", progress: 0 };
        }
        await ignoreLogError(() =>
            syncProductionVideoGenerationAsset({
                clientId: logClientId,
                title: log?.title,
                prompt: log?.prompt || "",
                model: task.model,
                taskId: task.id,
                status: "failed",
                error: message,
                config: logConfig,
            }),
        );
        throw new VideoJobError(message);
    }
    if (state.status === "pending") {
        if (Date.now() / 1000 > createdAt + VIDEO_JOB_DEADLINE_SECONDS) {
            const message = "Video generation timed out, please regenerate this shot";
            await ignoreLogError(() =>
                syncProductionVideoGenerationAsset({
                    clientId: logClientId,
                    title: log?.title,
                    prompt: log?.prompt || "",
                    model: task.model,
                    taskId: task.id,
                    status: "failed",
                    error: message,
                    config: logConfig,
                }),
            );
            throw new VideoJobError(message);
        }
        return { status: "pending", progress: state.progress };
    }
    if (state.result?.url) {
        let take: ShotTake = { url: state.result.url, storageKey: "", taskId: task.id };
        try {
            const persisted = await persistProductionVideo(state.result.url);
            take = { url: persisted.url, storageKey: persisted.storageKey, taskId: task.id };
        } catch {
            // Keep the upstream URL if local persist fails; the editor can retry later.
        }
        await ignoreLogError(() =>
            syncProductionVideoGenerationAsset({
                clientId: logClientId,
                title: log?.title,
                prompt: log?.prompt || "",
                model: task.model,
                taskId: task.id,
                status: "success",
                url: take.url,
                storageKey: take.storageKey || undefined,
                config: logConfig,
            }),
        );
        return { status: "done", take };
    }
    if (state.result?.blob) {
        let take: ShotTake;
        try {
            const persisted = await persistProductionVideo(state.result.blob);
            take = { url: persisted.url, storageKey: persisted.storageKey, taskId: task.id };
        } catch {
            take = { url: URL.createObjectURL(state.result.blob), storageKey: "", taskId: task.id };
        }
        await ignoreLogError(() =>
            syncProductionVideoGenerationAsset({
                clientId: logClientId,
                title: log?.title,
                prompt: log?.prompt || "",
                model: task.model,
                taskId: task.id,
                status: "success",
                url: take.url,
                storageKey: take.storageKey || undefined,
                config: logConfig,
            }),
        );
        return { status: "done", take };
    }
    if (Date.now() / 1000 > createdAt + VIDEO_JOB_DEADLINE_SECONDS) {
        const message = "Failed to save the generated video";
        await ignoreLogError(() =>
            syncProductionVideoGenerationAsset({
                clientId: logClientId,
                title: log?.title,
                prompt: log?.prompt || "",
                model: task.model,
                taskId: task.id,
                status: "failed",
                error: message,
                config: logConfig,
            }),
        );
        throw new VideoJobError(message);
    }
    return { status: "pending", progress: 100 };
}
