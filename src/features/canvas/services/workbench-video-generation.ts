import { nanoid } from "nanoid";

import i18n from "@canvas/i18n";
import { VIDEO_SECONDS_MAX, VIDEO_SECONDS_MIN, normalizeVideoResolutionValue, normalizeVideoSizeValue } from "@canvas/components/video-settings-panel";
import { VIDEO_POLL_INTERVAL_MS, VIDEO_POLL_MAX_ATTEMPTS } from "@canvas/constant/video-generation";
import { boolConfig, type AiConfig } from "@canvas/stores/use-config-store";
import { upsertGenerationAsset } from "@canvas/services/api/generation-assets";
import { VIDEO_POLL_TIMEOUT_MS, createVideoGenerationTask, pollVideoGenerationTask, storeGeneratedVideo, type VideoGenerationTask } from "@canvas/services/api/video";

let running = false;

export function isWorkbenchVideoRunning() {
    return running;
}

function buildVideoConfig(config: AiConfig, model: string): AiConfig {
    const seconds = String(config.videoSeconds || "6").trim() === "-1" ? "-1" : String(Math.max(VIDEO_SECONDS_MIN, Math.min(VIDEO_SECONDS_MAX, Math.floor(Number(config.videoSeconds) || 6))));
    return {
        ...config,
        model,
        videoModel: model,
        size: normalizeVideoSizeValue(config.size),
        videoSeconds: seconds,
        vquality: normalizeVideoResolutionValue(config.vquality),
        videoGenerateAudio: String(boolConfig(config.videoGenerateAudio, true)),
        videoWatermark: String(boolConfig(config.videoWatermark, false)),
    };
}

async function persistVideoLog(input: {
    id: string;
    prompt: string;
    model: string;
    config: AiConfig;
    status: "pending" | "success" | "failed";
    task?: VideoGenerationTask;
    error?: string;
    durationMs?: number;
    video?: { url: string; storageKey?: string; mimeType?: string; width?: number; height?: number; bytes?: number };
}) {
    await upsertGenerationAsset({
        client_id: input.id,
        kind: "video",
        source: "workbench",
        title: input.prompt.slice(0, 12) || i18n.t("workbench.untitled"),
        prompt: input.prompt,
        model: input.model,
        status: input.status,
        task_id: input.task?.id,
        error: input.error,
        attempt_id: input.task?.attemptId,
        config: {
            size: input.config.size,
            resolution: input.config.vquality,
            seconds: input.config.videoSeconds,
            duration_ms: input.durationMs,
            task_provider: input.task?.provider,
            generate_audio: String(input.config.videoGenerateAudio) === "true",
            watermark: String(input.config.videoWatermark) === "true",
        },
        assets: input.video
            ? [{ url: input.video.url, storage_key: input.video.storageKey, mime_type: input.video.mimeType, width: input.video.width, height: input.video.height, bytes: input.video.bytes }]
            : [],
    });
}

/** Run one workbench video job without requiring the video page to be mounted. */
export async function startWorkbenchVideoGeneration(input: { prompt: string; config: AiConfig; model: string }) {
    if (running) throw new Error(i18n.t("videoWorkbench.busy"));
    running = true;
    const startedAt = Date.now();
    const id = nanoid();
    const config = buildVideoConfig(input.config, input.model);
    try {
        const task = await createVideoGenerationTask(config, input.prompt, {}, { generationSource: "workbench" });
        await persistVideoLog({ id, prompt: input.prompt, model: input.model, config, status: "pending", task });
        for (let attempt = 0; attempt < VIDEO_POLL_MAX_ATTEMPTS; attempt += 1) {
            const state = await pollVideoGenerationTask(config, task);
            if (state.status === "completed") {
                const stored = await storeGeneratedVideo(state.result);
                await persistVideoLog({
                    id,
                    prompt: input.prompt,
                    model: input.model,
                    config,
                    status: "success",
                    task,
                    durationMs: Date.now() - startedAt,
                    video: { url: stored.url, storageKey: stored.storageKey, mimeType: stored.mimeType, width: stored.width, height: stored.height, bytes: stored.bytes },
                });
                return { id, status: "succeeded" as const };
            }
            if (state.status === "failed") throw new Error(state.error || i18n.t("workbench.generationFailed"));
            if (attempt === VIDEO_POLL_MAX_ATTEMPTS - 1 || Date.now() - startedAt > VIDEO_POLL_TIMEOUT_MS) throw new Error(i18n.t("videoWorkbench.timeout"));
            await new Promise((resolve) => setTimeout(resolve, VIDEO_POLL_INTERVAL_MS));
        }
        throw new Error(i18n.t("workbench.generationFailed"));
    } catch (error) {
        const message = error instanceof Error ? error.message : i18n.t("workbench.generationFailed");
        await persistVideoLog({ id, prompt: input.prompt, model: input.model, config, status: "failed", error: message, durationMs: Date.now() - startedAt }).catch(() => undefined);
        throw error instanceof Error ? error : new Error(message);
    } finally {
        running = false;
    }
}
