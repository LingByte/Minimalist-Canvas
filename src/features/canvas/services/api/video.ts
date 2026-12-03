import axios from "axios";
import { nanoid } from "nanoid";

import i18n from "@canvas/i18n";
import { getMediaBlob, setMediaBlob, uploadMediaFile, type UploadedFile } from "@canvas/services/file-storage";
import { isTauri } from "@canvas/services/fs-store";
import { ensurePublicFileUrl, ensurePublicImageUrl, isPubliclyReachableMediaUrl } from "@canvas/services/ensure-public-media";
import { getObjectStorageStatus, mirrorRemoteToObjectStorage, uploadCanvasMedia } from "@canvas/services/object-storage";
import { VIDEO_SECONDS_MAX, VIDEO_SECONDS_MIN } from "@canvas/components/video-settings-panel";
import { VIDEO_POLL_INTERVAL_MS, VIDEO_POLL_MAX_ATTEMPTS, VIDEO_POLL_TIMEOUT_MS } from "@canvas/constant/video-generation";
import { buildUsageRequest, resolveUsageRequestPath, trackUsageWithTokens, type UsageOrigin } from "@canvas/services/usage-meter";
import { boolConfig, buildApiUrl, modelOptionName, resolveModelRequestConfig, resolveModelScript, type AiConfig } from "@canvas/stores/use-config-store";
import { runModelPlugin } from "./model-plugin";
import type { ReferenceImage } from "@canvas/types/image";
import type { ReferenceAudio, ReferenceVideo } from "@canvas/types/media";

function videoOrigin(source?: "canvas" | "workbench"): UsageOrigin {
    if (source === "workbench") return "workbench";
    if (source === "canvas") return "canvas";
    return "other";
}

/** Soft caps aligned with Seedance2.5 / AICost docs. */
const MAX_REFERENCE_IMAGES = 30;
const MAX_REFERENCE_VIDEOS = 10;
const MAX_REFERENCE_AUDIOS = 10;

export type VideoGenerationReferences = {
    images?: ReferenceImage[];
    videos?: ReferenceVideo[];
    audios?: ReferenceAudio[];
};

type VideoResponse = {
    id: string;
    status?: string;
    progress?: number | string;
    fail_reason?: string;
    error?: { message?: string } | string | null;
    url?: string;
    result_url?: string;
    video_url?: string;
    content?: { video_url?: string; result_url?: string; url?: string } | string | null;
    metadata?: Record<string, unknown> | null;
    data?: Record<string, unknown> | null;
};
type ApiVideoResponse = VideoResponse | { code?: number | string; data?: VideoResponse | null; msg?: string; message?: string; error?: { message?: string } };
type ApiEnvelope<T> = T | { code?: number | string; data?: T | null; msg?: string; message?: string; error?: { message?: string } };
type RequestOptions = {
    signal?: AbortSignal;
    onProgress?: (progress: number) => void;
    /** URLs that must not be treated as a finished generation result (e.g. reference videos). */
    ignoreResultUrls?: string[];
    /** One id for this click, shared with the later generation-asset sync. */
    attemptId?: string;
    generationSource?: "canvas" | "workbench";
};
const apiText = (key: string, options?: Record<string, unknown>) => i18n.t(`apiErrors.${key}`, options);

/** Success statuses seen across OpenAI-compatible and upstream passthrough channels. */
const VIDEO_SUCCESS_STATUSES = new Set(["completed", "succeeded", "success", "done", "finished"]);
const VIDEO_FAILURE_STATUSES = new Set(["failed", "cancelled", "canceled", "error"]);
const VIDEO_POLL_TRANSIENT_RETRIES = 3;

export { VIDEO_POLL_INTERVAL_MS, VIDEO_POLL_MAX_ATTEMPTS, VIDEO_POLL_TIMEOUT_MS } from "@canvas/constant/video-generation";

export type VideoGenerationResult = { blob?: Blob; url?: string; mimeType?: string };
/** `media` = gateway async API (POST /media/generate + GET /media/status). */
export type VideoTaskProvider = "openai" | "plugin" | "media";
export type VideoGenerationTask = {
    id: string;
    provider: VideoTaskProvider;
    model: string;
    /** Public media URLs actually submitted upstream (after resolve/upload). */
    submittedReferenceUrls?: string[];
    /** Shared with the generation-asset sync for this click. */
    attemptId?: string;
};
export type VideoGenerationTaskState =
    | { status: "pending"; progress?: number }
    | { status: "completed"; result: VideoGenerationResult }
    | { status: "failed"; error: string };

/** Results for scripted (plugin) video models, which run their own create+poll in one shot at task creation. */
const pluginVideoResults = new Map<string, VideoGenerationResult>();
/** Avoid double-counting when wait/poll loops observe the same terminal task. */
const meteredVideoTasks = new Set<string>();
const videoTaskStartedAt = new Map<string, number>();
const videoTaskPrompts = new Map<string, string>();
const videoTaskMeta = new Map<
    string,
    { seconds: number; refs: number; quality?: string; size?: string; path: string; provider: VideoTaskProvider }
>();

/** Prefer media API for gateways that reject OpenAI `/videos` (per base URL, in-process). */
const videoDialectByBaseUrl = new Map<string, "openai" | "media">();

function videoDialectKey(baseUrl: string) {
    return baseUrl.trim().replace(/\/+$/, "").toLowerCase();
}

/** True when the gateway is telling us to use POST /v1/media/generate instead of /v1/videos. */
export function shouldFallbackToMediaVideoApi(message: string, status?: number) {
    if (status === 404 || status === 405) return true;
    const msg = message || "";
    if (!msg.trim()) return false;
    return (
        /\/v1\/media\/generate/i.test(msg) ||
        /media\/generate/i.test(msg) ||
        /不提供\s*OpenAI\s*视频/i.test(msg) ||
        /Invalid URL[^\n]*\/v1\/videos/i.test(msg) ||
        /Invalid URL\s*\(\s*POST\s*\/v1\/videos/i.test(msg)
    );
}

export function rememberVideoApiDialect(baseUrl: string, dialect: "openai" | "media") {
    const key = videoDialectKey(baseUrl);
    if (!key) return;
    videoDialectByBaseUrl.set(key, dialect);
}

export function preferredVideoApiDialect(baseUrl: string): "openai" | "media" | undefined {
    const key = videoDialectKey(baseUrl);
    if (!key) return undefined;
    return videoDialectByBaseUrl.get(key);
}

/** Coerce gateway task ids (string or number) into a pollable id. */
export function coerceMediaTaskId(value: unknown): string {
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(Math.trunc(value));
    if (typeof value === "bigint") return value.toString();
    return "";
}

/**
 * True when the gateway says the task id is unknown yet.
 * Right after create, some channels briefly return this before the task is indexed —
 * treat as pending, not a hard failure.
 */
export function isVideoTaskNotFoundMessage(message: string) {
    const msg = (message || "").trim();
    if (!msg) return false;
    return (
        /request_id\s*不存在/i.test(msg) ||
        /task[_ ]?id\s*不存在/i.test(msg) ||
        /任务\s*不存在/i.test(msg) ||
        /task\s*(id\s*)?(not\s+found|does\s+not\s+exist|unknown)/i.test(msg) ||
        /unknown\s+(task|request)/i.test(msg)
    );
}

/** Extract task id from media/generate (and similar) create responses. */
export function extractMediaVideoTaskId(payload: unknown): string {
    if (!payload || typeof payload !== "object") return "";
    const row = payload as Record<string, unknown>;
    // Prefer real task ids. Outer `request_id` is often only a trace id.
    const taskFirst = [row.task_id, row.taskId, row.id]
        .map((value) => coerceMediaTaskId(value))
        .find(Boolean);
    if (taskFirst) return taskFirst;
    for (const key of ["task_ids", "任务ids", "taskIds"] as const) {
        const list = row[key];
        if (Array.isArray(list) && list.length) {
            const fromList = coerceMediaTaskId(list[0]);
            if (fromList) return fromList;
        }
    }
    if (row.data && typeof row.data === "object") {
        const nested = extractMediaVideoTaskId(row.data);
        if (nested) return nested;
    }
    return coerceMediaTaskId(row.request_id) || coerceMediaTaskId(row.requestId) || "";
}

/** Gateways may use 0 or HTTP-style 200 for success envelopes. */
export function isGatewaySuccessCode(code: unknown) {
    return code === 0 || code === "0" || code === 200 || code === "200";
}

function gatewayStatusToken(value: unknown): string {
    if (!value || typeof value !== "object") return "";
    return String((value as { status?: unknown }).status || "")
        .trim()
        .toLowerCase();
}

function isGatewayFailureStatus(status: string) {
    return VIDEO_FAILURE_STATUSES.has(status) || status === "失败" || status === "错误";
}

/**
 * Upstream business failure text from a media create/status body.
 * Prefer real gateway copy (e.g. 余额不足) over our generic fallbacks.
 * Never treat a bare informational `msg` (e.g. "任务处理中") as failure.
 */
export function readGatewayFailureMessage(payload: unknown): string {
    if (!payload || typeof payload !== "object") return "";
    const row = payload as { code?: unknown; data?: unknown };
    if ("code" in row && row.code !== undefined) {
        if (isGatewaySuccessCode(row.code)) {
            // Success envelope — only fail when nested status is explicitly failed.
            if (isGatewayFailureStatus(gatewayStatusToken(row.data))) {
                return readApiErrorMessage(row.data) || readApiErrorMessage(payload);
            }
            return "";
        }
        return readApiErrorMessage(payload) || readApiErrorMessage(row.data);
    }
    // No envelope code: require an explicit failure status, do not use msg alone.
    const status = gatewayStatusToken(row) || gatewayStatusToken(row.data);
    if (isGatewayFailureStatus(status)) {
        return readApiErrorMessage(row.data) || readApiErrorMessage(payload);
    }
    return "";
}

export class VideoTaskCreateError extends Error {
    taskId?: string;
    constructor(message: string, taskId?: string) {
        super(message);
        this.name = "VideoTaskCreateError";
        this.taskId = taskId?.trim() || undefined;
    }
}

function aiApiUrl(config: AiConfig, path: string) {
    return buildApiUrl(config.baseUrl, path);
}

function aiHeaders(config: AiConfig, contentType?: string, extra?: Record<string, string>) {
    return {
        Authorization: `Bearer ${config.apiKey}`,
        ...(contentType ? { "Content-Type": contentType } : {}),
        ...(extra || {}),
    };
}

function generationAttemptId(existing?: string) {
    const value = existing?.trim() || "";
    if (/^[A-Za-z0-9_-]{8,64}$/.test(value)) return value;
    return nanoid();
}

export async function requestVideoGeneration(config: AiConfig, prompt: string, references: ReferenceImage[] | VideoGenerationReferences = [], options?: RequestOptions): Promise<VideoGenerationResult> {
    const task = await createVideoGenerationTask(config, prompt, references, options);
    return waitForVideoGenerationTask(config, task, options);
}

/** Poll until the task completes, fails, or times out. Soft network blips are retried. */
export async function waitForVideoGenerationTask(config: AiConfig, task: VideoGenerationTask, options?: RequestOptions): Promise<VideoGenerationResult> {
    let transientFailures = 0;
    const pollOptions = withSubmittedReferenceIgnores(task, options);
    for (let attempt = 0; attempt < VIDEO_POLL_MAX_ATTEMPTS; attempt += 1) {
        if (options?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
        try {
            const state = await pollVideoGenerationTask(config, task, pollOptions);
            transientFailures = 0;
            if (state.status === "completed") return state.result;
            if (state.status === "failed") throw new Error(state.error);
            if (typeof state.progress === "number") options?.onProgress?.(state.progress);
            if (attempt === VIDEO_POLL_MAX_ATTEMPTS - 1) throw new Error(apiText("videoTimeout", { provider: "" }));
        } catch (error) {
            if (axios.isCancel(error) || options?.signal?.aborted) throw error;
            if (error instanceof DOMException && error.name === "AbortError") throw error;
            // Definitive failure from poll (failed status) should not be retried as transient.
            if (error instanceof Error && !isLikelyTransientPollError(error)) throw error;
            transientFailures += 1;
            if (transientFailures > VIDEO_POLL_TRANSIENT_RETRIES || attempt === VIDEO_POLL_MAX_ATTEMPTS - 1) {
                throw error instanceof Error ? error : new Error(apiText("videoTaskQueryFailed"));
            }
        }
        await delay(VIDEO_POLL_INTERVAL_MS, options?.signal);
    }
    throw new Error(apiText("videoTimeout", { provider: "" }));
}

function isLikelyTransientPollError(error: Error) {
    const message = error.message || "";
    // Download failures after a completed task are not transient — surface them so the
    // user can retry "check status" once content is available.
    if (message.includes(apiText("videoDownloadFailed"))) return false;
    if (message.includes(apiText("videoGenerationFailed"))) return false;
    return (
        message.includes(apiText("videoTaskQueryFailed")) ||
        isVideoTaskNotFoundMessage(message) ||
        /network|timeout|502|503|504|ECONNRESET|Failed to fetch/i.test(message)
    );
}

function pendingOrFailedFromUpstream(message: string): VideoGenerationTaskState {
    if (isVideoTaskNotFoundMessage(message)) {
        return { status: "pending", progress: 0 };
    }
    return { status: "failed", error: message };
}

export async function createVideoGenerationTask(config: AiConfig, prompt: string, references: ReferenceImage[] | VideoGenerationReferences = [], options?: RequestOptions): Promise<VideoGenerationTask> {
    const selectedModel = (config.model || config.videoModel).trim();
    const requestConfig = resolveModelRequestConfig(config, selectedModel);
    const script = resolveModelScript(config, selectedModel);
    const refs = normalizeVideoReferences(references);
    let task: VideoGenerationTask;
    if (script) {
        task = await createPluginVideoTask(requestConfig, selectedModel, script, prompt, refs, options);
    } else {
        assertVideoConfig(requestConfig, requestConfig.model);
        task = await createOpenAIVideoTask(requestConfig, selectedModel, prompt, refs, options);
    }
    videoTaskStartedAt.set(task.id, Date.now());
    videoTaskPrompts.set(task.id, prompt);
    videoTaskMeta.set(task.id, {
        seconds: Math.max(1, Number(config.videoSeconds) || 5),
        refs: (refs.images?.length || 0) + (refs.videos?.length || 0) + (refs.audios?.length || 0),
        quality: config.vquality || undefined,
        size: config.size || undefined,
        path: resolveUsageRequestPath(
            requestConfig.baseUrl,
            task.provider === "media" ? "/media/generate" : "/videos",
            script ? "plugin" : undefined,
        ),
        provider: task.provider,
    });
    return task;
}

export function normalizeVideoReferences(references: ReferenceImage[] | VideoGenerationReferences): VideoGenerationReferences {
    if (Array.isArray(references)) {
        return { images: references, videos: [], audios: [] };
    }
    return {
        images: references.images || [],
        videos: references.videos || [],
        audios: references.audios || [],
    };
}

export async function pollVideoGenerationTask(config: AiConfig, task: VideoGenerationTask, options?: RequestOptions): Promise<VideoGenerationTaskState> {
    const pollOptions = withSubmittedReferenceIgnores(task, options);
    let state: VideoGenerationTaskState;
    if (task.provider === "plugin") {
        const result = pluginVideoResults.get(task.id);
        if (!result) state = { status: "failed", error: apiText("pluginVideoExpired") };
        else if (result.url && isIgnoredResultUrl(result.url, pollOptions.ignoreResultUrls)) {
            state = { status: "failed", error: apiText("videoGenerationFailed") };
        } else {
            state = { status: "completed", result };
        }
    } else if (task.provider === "media") {
        const requestConfig = resolveModelRequestConfig(config, task.model);
        assertVideoConfig(requestConfig, requestConfig.model);
        state = await pollMediaVideoTask(requestConfig, task, pollOptions);
    } else {
        const requestConfig = resolveModelRequestConfig(config, task.model);
        assertVideoConfig(requestConfig, requestConfig.model);
        state = await pollOpenAIVideoTask(requestConfig, task, pollOptions);
    }
    if (state.status === "completed" || state.status === "failed") {
        meterVideoTaskOnce(config, task, state, options);
    }
    return state;
}

function meterVideoTaskOnce(
    config: AiConfig,
    task: VideoGenerationTask,
    state: Extract<VideoGenerationTaskState, { status: "completed" } | { status: "failed" }>,
    options?: RequestOptions,
) {
    if (meteredVideoTasks.has(task.id)) return;
    meteredVideoTasks.add(task.id);
    const startedAt = videoTaskStartedAt.get(task.id) || Date.now();
    videoTaskStartedAt.delete(task.id);
    const prompt = videoTaskPrompts.get(task.id);
    videoTaskPrompts.delete(task.id);
    const meta = videoTaskMeta.get(task.id);
    videoTaskMeta.delete(task.id);
    const seconds = meta?.seconds || Math.max(1, Number(config.videoSeconds) || 5);
    const requestConfig = resolveModelRequestConfig(config, task.model);
    trackUsageWithTokens({
        capability: "video",
        model: task.model,
        origin: videoOrigin(options?.generationSource),
        status: state.status === "completed" ? "success" : "failed",
        durationMs: Date.now() - startedAt,
        units: seconds,
        unitKind: "seconds",
        request: buildUsageRequest({
            method: "POST",
            path:
                meta?.path ||
                resolveUsageRequestPath(
                    requestConfig.baseUrl,
                    "/videos",
                    task.provider === "plugin" ? "plugin" : undefined,
                ),
            prompt,
            params: [
                "create",
                `${seconds}s`,
                meta?.size || config.size || null,
                meta?.quality || config.vquality || null,
                meta?.refs ? `refs=${meta.refs}` : null,
                config.videoGenerateAudio === "true" ? "audio" : null,
                config.videoWatermark === "true" ? "watermark" : null,
            ],
        }),
        error: state.status === "failed" ? state.error : undefined,
    });
}

function withSubmittedReferenceIgnores(task: VideoGenerationTask, options?: RequestOptions): RequestOptions {
    const ignoreResultUrls = mergeIgnoreResultUrls(options?.ignoreResultUrls, task.submittedReferenceUrls);
    return ignoreResultUrls.length ? { ...options, ignoreResultUrls } : { ...options };
}

function mergeIgnoreResultUrls(...groups: Array<string[] | undefined>) {
    const urls: string[] = [];
    const seen = new Set<string>();
    for (const group of groups) {
        for (const candidate of group || []) {
            const value = candidate?.trim();
            if (!value || /^(image|video|audio):/i.test(value) || value.startsWith("data:") || value.startsWith("blob:")) continue;
            const key = normalizeResultUrlKey(value);
            if (seen.has(key)) continue;
            seen.add(key);
            urls.push(value);
        }
    }
    return urls;
}

async function createPluginVideoTask(config: AiConfig, model: string, script: string, prompt: string, references: VideoGenerationReferences, options?: RequestOptions): Promise<VideoGenerationTask> {
    if (!config.baseUrl.trim()) throw new Error(apiText("baseUrlRequired"));
    if (!config.apiKey.trim()) throw new Error(apiText("apiKeyRequired"));
    const images = await resolveImageReferences((references.images || []).slice(0, MAX_REFERENCE_IMAGES));
    const videoInputs = (references.videos || []).slice(0, MAX_REFERENCE_VIDEOS);
    const audioInputs = (references.audios || []).slice(0, MAX_REFERENCE_AUDIOS);
    const videos = await resolveFileReferences(videoInputs, "video");
    const audios = await resolveFileReferences(audioInputs, "audio");
    const submittedReferenceUrls = mergeIgnoreResultUrls(images, videos, audios, options?.ignoreResultUrls);
    const result = videoPluginResult(
        await runModelPlugin({
            capability: "video",
            script,
            config,
            prompt,
            images,
            videos,
            audios,
            params: {
                seconds: normalizeVideoSeconds(config.videoSeconds),
                size: normalizeVideoSize(config.size),
                resolution: normalizeVideoResolution(config.vquality),
                ratio: config.size,
                generateAudio: boolConfig(config.videoGenerateAudio, true),
                watermark: boolConfig(config.videoWatermark, false),
                videos,
                audios,
            },
            signal: options?.signal,
        }),
        submittedReferenceUrls,
    );
    const id = nanoid();
    pluginVideoResults.set(id, result);
    return { id, provider: "plugin", model, submittedReferenceUrls, attemptId: generationAttemptId(options?.attemptId) };
}

function videoPluginResult(result: unknown, ignoreResultUrls?: string[]): VideoGenerationResult {
    if (result instanceof Blob) return { blob: result };
    if (typeof result === "string") {
        if (isIgnoredResultUrl(result, ignoreResultUrls)) throw new Error(apiText("videoGenerationFailed"));
        return { url: result, mimeType: "video/mp4" };
    }
    if (result && typeof result === "object") {
        const record = result as Record<string, unknown>;
        if (record.blob instanceof Blob) return { blob: record.blob };
        const url = [record.result_url, record.url, record.video_url].find((value) => typeof value === "string" && value) as string | undefined;
        if (url) {
            if (isIgnoredResultUrl(url, ignoreResultUrls)) throw new Error(apiText("videoGenerationFailed"));
            return { url, mimeType: "video/mp4" };
        }
    }
    throw new Error(apiText("scriptNoVideo"));
}

export async function storeGeneratedVideo(
    result: VideoGenerationResult,
    options?: { onRemirrored?: (file: UploadedFile) => void },
): Promise<UploadedFile> {
    // Public upstream URL: show it immediately, then remirror on the server so
    // Dola/Akamai hotlink rules (Referer) can be satisfied and the canvas gets a CDN URL.
    if (result.url && isPublicMediaUrl(result.url)) {
        const upstreamUrl = result.url;
        const localKey = `video:${nanoid()}`;
        void remirrorPublicVideoInBackground(upstreamUrl, result.mimeType, options?.onRemirrored, localKey);
        void cachePublicVideoLocally(localKey, upstreamUrl, result.mimeType);
        return {
            url: upstreamUrl,
            storageKey: localKey,
            bytes: 0,
            mimeType: result.mimeType || "video/mp4",
        };
    }
    if (result.blob) {
        const stored = await uploadMediaFile(result.blob, "video");
        // No upstream URL on blob results — CDN is the durable fallback.
        try {
            const uploaded = await uploadCanvasMedia(result.blob, {
                contentType: stored.mimeType || result.mimeType || "video/mp4",
                purpose: "canvas",
            });
            if (uploaded?.accessUrl) return { ...stored, url: uploaded.accessUrl };
        } catch {
            // Keep local blob URL when cloud storage is unavailable.
        }
        return stored;
    }
    if (result.url) {
        try {
            return await uploadMediaFile(result.url, "video");
        } catch {
            return { url: result.url, storageKey: "", bytes: 0, mimeType: result.mimeType || "video/mp4" };
        }
    }
    throw new Error(apiText("noPlayableVideo"));
}

/** Best-effort server remirror; updates the node via onRemirrored when CDN is ready. */
async function remirrorPublicVideoInBackground(url: string, mimeType: string | undefined, onRemirrored: ((file: UploadedFile) => void) | undefined, localKey: string) {
    const delays = [0, 2_000, 8_000, 20_000];
    for (let attempt = 0; attempt < delays.length; attempt += 1) {
        if (delays[attempt]) {
            await new Promise((resolve) => window.setTimeout(resolve, delays[attempt]));
        }
        try {
            const mirrored = await mirrorRemoteToObjectStorage(url, "video");
            if (!mirrored?.accessUrl) continue;
            const file: UploadedFile = {
                url: mirrored.accessUrl,
                storageKey: localKey,
                bytes: mirrored.bytes || 0,
                mimeType: mirrored.mimeType || mimeType || "video/mp4",
            };
            void cachePublicVideoLocally(localKey, file.url, file.mimeType);
            onRemirrored?.(file);
            return;
        } catch {
            // Retry — upstream TTL often outlives the first remirror attempt.
        }
    }
}

/** Best-effort local cache; never blocks the UI on object-storage uploads. */
async function cachePublicVideoLocally(localKey: string, url: string, _mimeType?: string) {
    try {
        if (await getMediaBlob(localKey)) return;
        const blob = isTauri()
            ? await (await import("@tauri-apps/plugin-http")).fetch(url).then((res) => res.blob())
            : await (await fetch(url)).blob();
        if (blob.size) await setMediaBlob(localKey, blob);
    } catch {
        // Preview already uses the public URL; offline cache is optional.
    }
}

function buildOpenAICompatibleVideoPayload(
    config: AiConfig,
    model: string,
    prompt: string,
    imageRefs: string[],
    videoRefs: string[],
    audioRefs: string[],
) {
    const modelName = modelOptionName(model);
    const seconds = normalizeVideoSeconds(config.videoSeconds);
    const size = normalizeVideoSize(config.size);
    const resolution = normalizeVideoResolution(config.vquality);
    const payload: Record<string, unknown> = {
        model: modelName,
        prompt,
        seconds,
        resolution,
        resolution_name: resolution,
        preset: "normal",
    };
    if (size) {
        payload.size = size;
        // Some video channels (MaxForAI) accept ratio instead of WxH size.
        const ratio = sizeToAspectRatio(size);
        if (ratio) {
            payload.ratio = ratio;
            payload.aspect_ratio = ratio;
        }
    }
    payload.generate_audio = boolConfig(config.videoGenerateAudio, true);
    payload.watermark = boolConfig(config.videoWatermark, false);
    // Upstream (e.g. dq-sd933) rejects multiple image fields at once:
    // "use only one image reference field, got images and image"
    if (imageRefs.length === 1) {
        payload.image = imageRefs[0];
    } else if (imageRefs.length > 1) {
        payload.images = imageRefs;
    }
    // Always use array fields for video/audio so we never collide with
    // boolean `audio: true` (MiniMax H3 generate-audio flag).
    if (videoRefs.length) payload.videos = videoRefs;
    if (audioRefs.length) payload.audios = audioRefs;
    return payload;
}

async function createOpenAIVideoTask(config: AiConfig, model: string, prompt: string, references: VideoGenerationReferences, options?: RequestOptions): Promise<VideoGenerationTask> {
    // Prefer public 七猴 URLs for references. Large data URLs often
    // trip upstream nginx body limits (HTML 400 / fail_to_fetch_task).
    const imageRefs = await resolveImageReferences((references.images || []).slice(0, MAX_REFERENCE_IMAGES));
    const videoInputs = (references.videos || []).slice(0, MAX_REFERENCE_VIDEOS);
    const audioInputs = (references.audios || []).slice(0, MAX_REFERENCE_AUDIOS);
    // Must yield public https URLs. Fail before submit — silent drops made
    // upstream (Dola) reply “please upload reference video 1”.
    const videoRefs = await resolveFileReferences(videoInputs, "video");
    const audioRefs = await resolveFileReferences(audioInputs, "audio");
    const payload = buildOpenAICompatibleVideoPayload(config, model, prompt, imageRefs, videoRefs, audioRefs);
    const attemptId = generationAttemptId(options?.attemptId);
    const submittedReferenceUrls = mergeIgnoreResultUrls(imageRefs, videoRefs, audioRefs, options?.ignoreResultUrls);
    const preferred = preferredVideoApiDialect(config.baseUrl);

    if (preferred === "media") {
        return createMediaVideoTask(config, model, payload, submittedReferenceUrls, attemptId, options);
    }

    try {
        const created = unwrapVideoResponse(
            (
                await axios.post<ApiVideoResponse>(aiApiUrl(config, "/videos"), payload, {
                    headers: aiHeaders(config, "application/json", { "X-Generation-Attempt-Id": attemptId }),
                    signal: options?.signal,
                })
            ).data,
        );
        const openaiId = coerceMediaTaskId(created.id);
        if (!openaiId) {
            const upstream = readGatewayFailureMessage(created) || readApiErrorMessage(created);
            throw new VideoTaskCreateError(upstream || apiText("noVideoTaskId"));
        }
        rememberVideoApiDialect(config.baseUrl, "openai");
        return {
            id: openaiId,
            provider: "openai",
            model,
            submittedReferenceUrls,
            attemptId,
        };
    } catch (error) {
        if (error instanceof VideoTaskCreateError) throw error;
        const message = readAxiosError(error, apiText("videoTaskCreateFailed"));
        const status = axios.isAxiosError(error) ? error.response?.status : undefined;
        if (shouldFallbackToMediaVideoApi(message, status)) {
            rememberVideoApiDialect(config.baseUrl, "media");
            return createMediaVideoTask(config, model, payload, submittedReferenceUrls, attemptId, options);
        }
        const taskId = axios.isAxiosError(error) ? extractMediaVideoTaskId(error.response?.data) : "";
        throw new VideoTaskCreateError(message, taskId || undefined);
    }
}

function acceptMediaCreatePayload(
    config: AiConfig,
    model: string,
    payload: unknown,
    submittedReferenceUrls: string[],
    attemptId: string,
): VideoGenerationTask {
    const id = extractMediaVideoTaskId(payload);
    const failure = readGatewayFailureMessage(payload);
    if (failure) {
        // Upstream often still allocates a task id when rejecting (e.g. 余额不足).
        throw new VideoTaskCreateError(failure, id || undefined);
    }
    if (!id) {
        const upstream = readApiErrorMessage(payload);
        throw new VideoTaskCreateError(upstream || apiText("noVideoTaskId"));
    }
    rememberVideoApiDialect(config.baseUrl, "media");
    return {
        id,
        provider: "media",
        model,
        submittedReferenceUrls,
        attemptId,
    };
}

async function createMediaVideoTask(
    config: AiConfig,
    model: string,
    payload: Record<string, unknown>,
    submittedReferenceUrls: string[],
    attemptId: string,
    options?: RequestOptions,
): Promise<VideoGenerationTask> {
    try {
        const response = await axios.post<unknown>(aiApiUrl(config, "/media/generate"), payload, {
            headers: aiHeaders(config, "application/json", { "X-Generation-Attempt-Id": attemptId }),
            signal: options?.signal,
        });
        return acceptMediaCreatePayload(config, model, response.data, submittedReferenceUrls, attemptId);
    } catch (error) {
        if (error instanceof VideoTaskCreateError) throw error;
        if (axios.isAxiosError(error) && error.response?.data) {
            try {
                return acceptMediaCreatePayload(config, model, error.response.data, submittedReferenceUrls, attemptId);
            } catch (parsed) {
                if (parsed instanceof VideoTaskCreateError) throw parsed;
            }
            const message = readAxiosError(error, apiText("videoTaskCreateFailed"));
            const taskId = extractMediaVideoTaskId(error.response.data);
            throw new VideoTaskCreateError(message, taskId || undefined);
        }
        throw new VideoTaskCreateError(readAxiosError(error, apiText("videoTaskCreateFailed")));
    }
}

async function pollMediaVideoTask(config: AiConfig, task: VideoGenerationTask, options?: RequestOptions): Promise<VideoGenerationTaskState> {
    try {
        const response = await axios.get<unknown>(aiApiUrl(config, "/media/status"), {
            headers: aiHeaders(config),
            params: { task_id: task.id },
            signal: options?.signal,
        });
        const envelopeFailure = readGatewayFailureMessage(response.data);
        if (envelopeFailure) {
            return pendingOrFailedFromUpstream(envelopeFailure);
        }
        const video = normalizeMediaStatusPayload(response.data);
        const status = String(video.status || "").trim().toLowerCase();
        const failMessage = readVideoFailureMessage(video);
        if (VIDEO_SUCCESS_STATUSES.has(status) || status === "成功") {
            const url = videoResultUrl(video);
            if (url && isIgnoredResultUrl(url, options?.ignoreResultUrls)) {
                return { status: "pending", progress: readVideoProgress(video) };
            }
            if (url) {
                return { status: "completed", result: await videoResultFromUrl(url, options) };
            }
            return { status: "pending", progress: readVideoProgress(video) };
        }
        if (VIDEO_FAILURE_STATUSES.has(status) || status === "失败" || status === "错误") {
            const error = failMessage || apiText("videoGenerationFailed");
            return pendingOrFailedFromUpstream(error);
        }
        return { status: "pending", progress: readVideoProgress(video) };
    } catch (error) {
        if (axios.isCancel(error) || options?.signal?.aborted) throw error;
        if (error instanceof Error && error.message.includes(apiText("videoDownloadFailed"))) throw error;
        if (axios.isAxiosError(error) && error.response?.data) {
            const failed = readFailedTaskState(error.response.data);
            if (failed) return pendingOrFailedFromUpstream(failed.error);
            const upstream = readGatewayFailureMessage(error.response.data) || readAxiosError(error, "");
            if (upstream) return pendingOrFailedFromUpstream(upstream);
        }
        throw new Error(readAxiosError(error, apiText("videoTaskQueryFailed")));
    }
}

function normalizeMediaStatusPayload(payload: unknown): VideoResponse {
    if (!payload || typeof payload !== "object") {
        throw new Error(apiText("videoTaskQueryFailed"));
    }
    try {
        return unwrapVideoResponse(payload as ApiVideoResponse);
    } catch {
        const row = payload as { data?: unknown };
        if (row.data && typeof row.data === "object") return row.data as VideoResponse;
        return payload as VideoResponse;
    }
}

/** Promote canvas image refs to publicly reachable cloud URLs before submit. */
async function resolveImageReferences(references: ReferenceImage[]): Promise<string[]> {
    const imagesOnly = references.filter((image) => {
        const source = image.url || image.dataUrl || "";
        return !/\.(mp4|webm|mov|m4v|mkv)(\?|#|$)/i.test(source) && !/^data:video\//i.test(source) && !/^video\//i.test(image.type || "");
    });
    return Promise.all(imagesOnly.map((image) => ensurePublicImageUrl(image)));
}

type FileReference = { url?: string; storageKey?: string; name?: string; type?: string };

async function resolveFileReferences(references: FileReference[], kind: "video" | "audio"): Promise<string[]> {
    return Promise.all(references.map((item) => resolveOneFileReference(item, kind)));
}

/**
 * Reference video/audio must be a URL the upstream worker can fetch.
 * Local blob:/data: URLs are uploaded first; failures throw explicitly.
 */
async function resolveOneFileReference(item: FileReference, kind: "video" | "audio"): Promise<string> {
    if (item.url && isPubliclyReachableMediaUrl(item.url)) return item.url;

    if (kind === "audio") {
        const status = await getObjectStorageStatus();
        if (!status.enabled) {
            throw new Error(apiText("referenceMediaStorageRequired"));
        }
    }

    return ensurePublicFileUrl(item, kind);
}

function sizeToAspectRatio(size: string): string | null {
    const match = /^(\d+)x(\d+)$/.exec(size);
    if (!match) return null;
    const width = Number(match[1]);
    const height = Number(match[2]);
    if (!width || !height) return null;
    if (width === height) return "1:1";
    if (width > height) return "16:9";
    return "9:16";
}

async function pollOpenAIVideoTask(config: AiConfig, task: VideoGenerationTask, options?: RequestOptions): Promise<VideoGenerationTaskState> {
    try {
        const video = unwrapVideoResponse((await axios.get<ApiVideoResponse>(aiApiUrl(config, `/videos/${task.id}`), { headers: aiHeaders(config), signal: options?.signal })).data);
        const nestedStatus =
            video && typeof video === "object" && "data" in video && video.data && typeof video.data === "object"
                ? String((video.data as { status?: unknown }).status || "").trim().toLowerCase()
                : "";
        const status = String(video.status || nestedStatus || "").trim().toLowerCase();
        if (VIDEO_SUCCESS_STATUSES.has(status)) {
            const url = videoResultUrl(video);
            // When the only poll URL is a known reference, do not fall back to /content —
            // some gateways proxy ResultURL which is still the reference echo.
            if (url && isIgnoredResultUrl(url, options?.ignoreResultUrls)) {
                return { status: "pending", progress: readVideoProgress(video) };
            }
            if (url) {
                return { status: "completed", result: await videoResultFromUrl(url, options) };
            }
            try {
                const content = await axios.get<Blob>(aiApiUrl(config, `/videos/${task.id}/content`), { headers: aiHeaders(config), responseType: "blob", signal: options?.signal });
                await assertVideoBlob(content.data);
                return { status: "completed", result: { blob: content.data } };
            } catch (error) {
                if (axios.isCancel(error) || options?.signal?.aborted) throw error;
                // Success without a usable URL yet — keep polling until result_url appears.
                return { status: "pending", progress: readVideoProgress(video) };
            }
        }
        if (VIDEO_FAILURE_STATUSES.has(status)) {
            const error = readVideoFailureMessage(video) || apiText("videoGenerationFailed");
            return pendingOrFailedFromUpstream(error);
        }
        return { status: "pending", progress: readVideoProgress(video) };
    } catch (error) {
        if (axios.isCancel(error) || options?.signal?.aborted) throw error;
        if (error instanceof Error && error.message.includes(apiText("videoDownloadFailed"))) throw error;
        // Some gateways return HTTP 4xx with the failed-task body still populated.
        if (axios.isAxiosError(error) && error.response?.data) {
            const failed = readFailedTaskState(error.response.data);
            if (failed) {
                if (isVideoTaskNotFoundMessage(failed.error)) {
                    // Numeric media task ids often fail on /videos/{id}; try /media/status.
                    rememberVideoApiDialect(config.baseUrl, "media");
                    return pollMediaVideoTask(config, { ...task, provider: "media" }, options);
                }
                return pendingOrFailedFromUpstream(failed.error);
            }
            const upstream = readGatewayFailureMessage(error.response.data) || readAxiosError(error, "");
            if (upstream && isVideoTaskNotFoundMessage(upstream)) {
                rememberVideoApiDialect(config.baseUrl, "media");
                return pollMediaVideoTask(config, { ...task, provider: "media" }, options);
            }
            if (upstream) return pendingOrFailedFromUpstream(upstream);
        }
        const message = readAxiosError(error, apiText("videoTaskQueryFailed"));
        if (isVideoTaskNotFoundMessage(message)) {
            rememberVideoApiDialect(config.baseUrl, "media");
            return pollMediaVideoTask(config, { ...task, provider: "media" }, options);
        }
        throw new Error(message);
    }
}

function readVideoFailureMessage(video: VideoResponse): string {
    const nested = video.data && typeof video.data === "object" ? video.data : null;
    return (
        readApiErrorMessage(video.fail_reason) ||
        readApiErrorMessage(video.error) ||
        (nested
            ? readApiErrorMessage(nested.fail_reason) ||
              readApiErrorMessage(nested.error) ||
              readApiErrorMessage(nested.message) ||
              readApiErrorMessage(nested.msg)
            : "") ||
        ""
    );
}

function readFailedTaskState(payload: unknown): Extract<VideoGenerationTaskState, { status: "failed" }> | null {
    if (!payload || typeof payload !== "object") return null;
    const video = payload as VideoResponse;
    const nested = video.data && typeof video.data === "object" ? video.data : null;
    const status = String(video.status || nested?.status || "")
        .trim()
        .toLowerCase();
    const reason = readVideoFailureMessage(video);
    if (VIDEO_FAILURE_STATUSES.has(status) || reason) {
        return { status: "failed", error: reason || apiText("videoGenerationFailed") };
    }
    return null;
}

function readVideoProgress(video: VideoResponse): number | undefined {
    const nested = video.data && typeof video.data === "object" ? video.data : null;
    const metadata = video.metadata && typeof video.metadata === "object" ? video.metadata : null;
    const raw =
        video.progress ??
        nested?.progress ??
        metadata?.progress;
    if (typeof raw === "number" && Number.isFinite(raw)) {
        return Math.max(0, Math.min(100, Math.round(raw)));
    }
    if (typeof raw === "string") {
        const matched = raw.trim().match(/^(\d+(?:\.\d+)?)\s*%?$/);
        if (!matched) return undefined;
        const value = Number(matched[1]);
        if (!Number.isFinite(value)) return undefined;
        return Math.max(0, Math.min(100, Math.round(value)));
    }
    return undefined;
}

async function videoResultFromUrl(url: string, options?: RequestOptions): Promise<VideoGenerationResult> {
    // Prefer the public URL so the canvas can render immediately. Downloading the
    // full MP4 here (and then re-uploading) left nodes stuck on "generating".
    if (isPublicMediaUrl(url)) {
        if (options?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
        return { url, mimeType: "video/mp4" };
    }
    try {
        const response = await axios.get<Blob>(url, { responseType: "blob", signal: options?.signal });
        await assertVideoBlob(response.data);
        return { blob: response.data };
    } catch (error) {
        if (axios.isCancel(error) || options?.signal?.aborted) throw error;
        return { url, mimeType: "video/mp4" };
    }
}

function assertVideoConfig(config: AiConfig, model: string) {
    if (!model) throw new Error(apiText("videoModelRequired"));
    if (!config.baseUrl.trim()) throw new Error(apiText("baseUrlRequired"));
    if (!config.apiKey.trim()) throw new Error(apiText("apiKeyRequired"));
    if (config.apiFormat === "gemini") throw new Error(apiText("geminiVideoUnsupported"));
    if (config.apiFormat === "anthropic") throw new Error(apiText("anthropicVideoUnsupported"));
}

export function normalizeVideoSeconds(value: string) {
    const seconds = Math.floor(Number(value) || 6);
    return String(Math.max(VIDEO_SECONDS_MIN, Math.min(VIDEO_SECONDS_MAX, seconds)));
}

function normalizeVideoSize(value: string) {
    if (value === "auto") return null;
    const size = value || "1280x720";
    if (/^\d+x\d+$/.test(size)) return size;
    return ["9:16", "2:3", "3:4"].includes(size) ? "720x1280" : "1280x720";
}

export function normalizeVideoResolution(value: string) {
    if (value === "low") return "480p";
    if (value === "auto" || value === "high" || value === "medium") return "720p";
    const resolution = value.replace(/p$/i, "") || "720";
    return `${resolution}p`;
}

function unwrapVideoResponse(payload: ApiVideoResponse): VideoResponse {
    const data = unwrapEnvelope(payload, apiText("noVideoTask"));
    if (!data || typeof data !== "object") throw new Error(apiText("noVideoTask"));
    return data as VideoResponse;
}

function unwrapEnvelope<T>(payload: ApiEnvelope<T>, emptyMessage: string): T {
    if (!payload) throw new Error(emptyMessage);
    if (typeof payload === "object" && "code" in payload && payload.code !== undefined) {
        if (!isGatewaySuccessCode(payload.code)) {
            throw new Error(readApiErrorMessage(payload) || apiText("requestFailed"));
        }
        if (!payload.data) throw new Error(emptyMessage);
        return payload.data;
    }
    return payload as T;
}

function videoResultUrl(payload: VideoResponse) {
    const nested = payload.data && typeof payload.data === "object" ? payload.data : null;
    const contentUrl =
        typeof payload.content === "string"
            ? payload.content
            : payload.content && typeof payload.content === "object"
              ? [payload.content.result_url, payload.content.video_url, payload.content.url].find((value) => typeof value === "string" && value)
              : undefined;
    const nestedContent = nested?.content;
    const nestedContentUrl =
        typeof nestedContent === "string"
            ? nestedContent
            : nestedContent && typeof nestedContent === "object"
              ? [
                    (nestedContent as { result_url?: unknown }).result_url,
                    (nestedContent as { video_url?: unknown }).video_url,
                    (nestedContent as { url?: unknown }).url,
                ].find((value) => typeof value === "string" && value)
              : undefined;
    const metadata = payload.metadata && typeof payload.metadata === "object" ? payload.metadata : null;
    const metadataUrl = metadata
        ? [metadata.result_url, metadata.download_url, metadata.url, metadata.video_url].find((value) => typeof value === "string" && value)
        : undefined;
    const nestedUrl = nested
        ? [nested.result_url, nested.url, nested.video_url, nested.local_preview_url, nestedContentUrl].find((value) => typeof value === "string" && value)
        : undefined;
    // Prefer dedicated result fields over bare video_url/url — upstream often echoes the
    // reference video in video_url while the finished output is only in result_url.
    return ([payload.result_url, payload.url, payload.video_url, contentUrl, nestedUrl, metadataUrl].find(
        (url) => typeof url === "string" && (isPublicMediaUrl(url) || /\.mp4(\?|#|$)/i.test(url)),
    ) as string | undefined);
}

function normalizeResultUrlKey(url: string) {
    try {
        const parsed = new URL(url);
        return `${parsed.origin}${parsed.pathname}`.toLowerCase();
    } catch {
        return url.trim().toLowerCase();
    }
}

function isIgnoredResultUrl(url: string, ignoreResultUrls?: string[]) {
    if (!url || !ignoreResultUrls?.length) return false;
    const key = normalizeResultUrlKey(url);
    return ignoreResultUrls.some((candidate) => candidate && normalizeResultUrlKey(candidate) === key);
}

function readApiErrorMessage(value: unknown): string {
    if (!value) return "";
    if (typeof value === "string") {
        try {
            const parsed = JSON.parse(value);
            const inner = readApiErrorMessage(parsed) || value;
            if (inner === value && typeof parsed === "object" && Object.keys(parsed).length === 0) return "";
            return inner;
        } catch {
            if (/<[a-z][\s\S]*>/i.test(value)) return apiText("htmlError", { preview: `${value.slice(0, 80)}...` });
            return value;
        }
    }
    if (typeof value !== "object") return "";
    const payload = value as {
        msg?: unknown;
        message?: unknown;
        error?: unknown;
        detail?: unknown;
        fail_reason?: unknown;
        data?: unknown;
    };
    // error may be a string or an object containing a message.
    const errorMsg =
        typeof payload.error === "string"
            ? payload.error
            : (payload.error as { message?: unknown })?.message;
    const nested =
        payload.data && typeof payload.data === "object"
            ? (payload.data as { error?: unknown; fail_reason?: unknown; message?: unknown; msg?: unknown })
            : null;
    return (
        readApiErrorMessage(payload.fail_reason) ||
        readApiErrorMessage(payload.msg) ||
        readApiErrorMessage(payload.message) ||
        readApiErrorMessage(errorMsg) ||
        readApiErrorMessage(payload.detail) ||
        (nested
            ? readApiErrorMessage(nested.fail_reason) ||
              readApiErrorMessage(nested.error) ||
              readApiErrorMessage(nested.message) ||
              readApiErrorMessage(nested.msg)
            : "") ||
        ""
    );
}

function readAxiosError(error: unknown, fallback: string) {
    if (axios.isCancel(error)) return apiText("requestCanceled");
    if (axios.isAxiosError<{ error?: { message?: string }; msg?: string; message?: string; code?: number | string }>(error)) {
        if (!error.response && error.code === "ERR_NETWORK") return apiText("networkRequestFailed");
        const responseData = error.response?.data;
        return readApiErrorMessage(responseData) || statusMessage(error.response?.status, fallback);
    }
    if (error instanceof DOMException && error.name === "AbortError") return apiText("requestCanceled");
    return error instanceof Error ? readApiErrorMessage(error.message) || error.message : fallback;
}

function statusMessage(status: number | undefined, fallback: string) {
    if (status === 401 || status === 403) return apiText("authenticationFailed");
    if (status === 429) return apiText("rateLimited");
    return status ? `${fallback}（${status}）` : fallback;
}

async function assertVideoBlob(blob: Blob) {
    if (!blob.type.includes("json")) return;
    let payload: { code?: number; msg?: string; error?: { message?: string } };
    try {
        payload = JSON.parse(await blob.text()) as { code?: number; msg?: string; error?: { message?: string } };
    } catch {
        return;
    }
    if (typeof payload.code === "number" && payload.code !== 0) throw new Error(readApiErrorMessage(payload) || apiText("videoDownloadFailed"));
    if (payload.error?.message) throw new Error(readApiErrorMessage(payload.error.message) || payload.error.message);
}

function isPublicMediaUrl(value: string) {
    return /^https?:\/\//i.test(value || "");
}

function delay(ms: number, signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
            reject(new DOMException("Aborted", "AbortError"));
            return;
        }
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener(
            "abort",
            () => {
                clearTimeout(timer);
                reject(new DOMException("Aborted", "AbortError"));
            },
            { once: true },
        );
    });
}
