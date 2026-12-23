import i18n from "@canvas/i18n";
import { anthropicApiUrl, anthropicHeaders } from "@canvas/services/api/anthropic";
import { runModelPlugin, type PluginRequestStart } from "@canvas/services/api/model-plugin";
import { ttsFetch } from "@canvas/services/api/tts/http";
import { estimateTextTokens, parseProviderUsage, type TokenUsage } from "@canvas/services/usage-meter";
import {
    buildApiUrl,
    defaultConfig,
    encodeChannelModel,
    resolveModelRequestConfig,
    type ApiCallFormat,
    type ModelCapability,
} from "@canvas/stores/use-config-store";

export const DEFAULT_CONNECTION_PROMPT = "你好";
export const DEFAULT_CONNECTION_PROMPTS: Record<ModelCapability, string> = {
    text: DEFAULT_CONNECTION_PROMPT,
    image: "一只橘猫坐在窗台上，阳光，简洁插画",
    video: "一只橘猫慢慢转头看向镜头，固定机位，自然光",
    audio: "你好，这是一段语音测试。",
};
export const CONNECTION_TEST_TIMEOUT_MS = 10 * 60_000;

export type ModelConnectionChannel = {
    id?: string;
    name?: string;
    baseUrl: string;
    apiKey: string;
    apiFormat: ApiCallFormat;
};

export type ModelConnectionTestInput = {
    channel: ModelConnectionChannel;
    modelName: string;
    capability: ModelCapability;
    script: string;
    prompt?: string;
    signal?: AbortSignal;
    onDelta?: (text: string) => void;
    onRequestStart?: (info: PluginRequestStart) => void;
};

export type ModelConnectionMedia = {
    kind: "image" | "video";
    src?: string;
    blob?: Blob;
    filename: string;
};

export type ModelConnectionTestResult = {
    ok: true;
    durationMs: number;
    usedScript: boolean;
    preview: string;
    usage: TokenUsage | null;
    media?: ModelConnectionMedia[];
};

export function defaultConnectionPrompt(capability: ModelCapability = "text") {
    return i18n.t(`config.scriptEditor.defaultPrompts.${capability}`) || DEFAULT_CONNECTION_PROMPTS[capability];
}

export function buildConnectionTestConfig(input: Omit<ModelConnectionTestInput, "prompt" | "signal" | "onDelta" | "onRequestStart">) {
    const channelId = input.channel.id?.trim() || "connection-test";
    const modelName = input.modelName.trim();
    const encoded = encodeChannelModel(channelId, modelName);
    const script = input.script.trim() || undefined;
    return {
        ...defaultConfig,
        channelMode: "local" as const,
        baseUrl: input.channel.baseUrl.trim(),
        apiKey: input.channel.apiKey.trim(),
        apiFormat: input.channel.apiFormat,
        model: encoded,
        textModel: encoded,
        imageModel: encoded,
        videoModel: encoded,
        audioModel: encoded,
        count: "1",
        systemPrompt: "",
        channels: [
            {
                id: channelId,
                name: input.channel.name?.trim() || channelId,
                baseUrl: input.channel.baseUrl.trim(),
                apiKey: input.channel.apiKey.trim(),
                apiFormat: input.channel.apiFormat,
                models: [{ name: modelName, capability: input.capability, script }],
            },
        ],
    };
}

function pluginTextAnswer(result: unknown) {
    if (typeof result === "string") return result;
    if (result && typeof result === "object") {
        const row = result as Record<string, unknown>;
        if (typeof row.text === "string") return row.text;
        if (typeof row.content === "string") return row.content;
    }
    return String(result ?? "");
}

function extensionFromMime(mime: string) {
    if (mime.includes("jpeg") || mime.includes("jpg")) return "jpg";
    if (mime.includes("webp")) return "webp";
    if (mime.includes("gif")) return "gif";
    if (mime.includes("png")) return "png";
    if (mime.includes("webm")) return "webm";
    if (mime.includes("quicktime")) return "mov";
    if (mime.includes("mp4")) return "mp4";
    return "";
}

function extensionFromSource(source: string | undefined, fallback: string) {
    if (!source) return fallback;
    const dataMime = source.match(/^data:([^;,]+)/i)?.[1]?.toLowerCase();
    const fromData = dataMime ? extensionFromMime(dataMime) : "";
    if (fromData) return fromData;
    const fromMime = source.includes("/") && !source.includes("://") ? extensionFromMime(source.toLowerCase()) : "";
    if (fromMime) return fromMime;
    try {
        const path = new URL(source, "https://local.invalid").pathname;
        const match = path.match(/\.([a-z0-9]{2,5})$/i);
        if (match?.[1]) return match[1].toLowerCase();
    } catch {
        // Keep the fallback when the source is not a URL.
    }
    return fallback;
}

export function connectionMediaFilename(kind: "image" | "video", source?: string, mimeType?: string, index = 0) {
    const fallback = kind === "image" ? "png" : "mp4";
    const ext = extensionFromSource(mimeType || source, fallback);
    return kind === "image" ? `connection-test-${index + 1}.${ext}` : `connection-test.${ext}`;
}

export function imageConnectionMedia(images: Array<{ dataUrl?: string }>): ModelConnectionMedia[] {
    return images
        .map((image, index) => image.dataUrl?.trim())
        .filter((src): src is string => Boolean(src))
        .map((src, index) => ({
            kind: "image" as const,
            src,
            filename: connectionMediaFilename("image", src, undefined, index),
        }));
}

export function videoConnectionMedia(video: { url?: string; blob?: Blob; mimeType?: string }): ModelConnectionMedia[] {
    if (!video.blob && !video.url?.trim()) return [];
    return [
        {
            kind: "video",
            src: video.blob ? undefined : video.url?.trim() || undefined,
            blob: video.blob,
            filename: connectionMediaFilename("video", video.url, video.mimeType || video.blob?.type),
        },
    ];
}

function previewText(value: string, max = 240) {
    const text = value.replace(/\s+/g, " ").trim();
    if (text.length <= max) return text;
    return `${text.slice(0, max - 1)}…`;
}

function usageOrEstimate(usage: TokenUsage | null | undefined, prompt: string, output: string) {
    if (usage && (usage.inputTokens != null || usage.outputTokens != null || usage.cacheReadTokens != null || usage.cacheWriteTokens != null || usage.totalTokens != null)) {
        return usage;
    }
    return estimateTextTokens(prompt.length, output.length);
}

function mergeUsage(current: TokenUsage | null, payload: unknown) {
    const next = parseProviderUsage(payload);
    if (!next) return current;
    return current ? { ...current, ...next } : next;
}

function openaiText(payload: unknown) {
    if (!payload || typeof payload !== "object") return "";
    const choices = (payload as { choices?: unknown }).choices;
    const first = Array.isArray(choices) ? choices[0] : undefined;
    const message = first && typeof first === "object" ? (first as { message?: { content?: unknown } }).message : undefined;
    const content = message?.content;
    if (typeof content === "string") return content;
    if (!Array.isArray(content)) return "";
    return content
        .map((part) => (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string" ? (part as { text: string }).text : ""))
        .join("");
}

function geminiText(payload: unknown) {
    if (!payload || typeof payload !== "object") return "";
    const candidates = (payload as { candidates?: unknown }).candidates;
    const first = Array.isArray(candidates) ? candidates[0] : undefined;
    const parts = first && typeof first === "object" ? (first as { content?: { parts?: unknown } }).content?.parts : undefined;
    if (!Array.isArray(parts)) return "";
    return parts.map((part) => (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string" ? (part as { text: string }).text : "")).join("");
}

function anthropicText(payload: unknown) {
    if (!payload || typeof payload !== "object") return "";
    const content = (payload as { content?: unknown }).content;
    if (!Array.isArray(content)) return "";
    return content
        .filter((part) => part && typeof part === "object" && (part as { type?: unknown }).type === "text")
        .map((part) => (typeof (part as { text?: unknown }).text === "string" ? (part as { text: string }).text : ""))
        .join("");
}

function geminiGenerateUrl(baseUrl: string, model: string) {
    const normalized = baseUrl.trim().replace(/\/+$/, "");
    const lower = normalized.toLowerCase();
    const root = lower.endsWith("/v1") || lower.endsWith("/v1beta") ? normalized : `${normalized}/v1beta`;
    return `${root}/models/${encodeURIComponent(model.trim().replace(/^models\//, ""))}:generateContent`;
}

async function readUpstreamJson(response: Response) {
    const text = await response.text();
    let payload: unknown = text;
    if (text) {
        try {
            payload = JSON.parse(text) as unknown;
        } catch {
            payload = text;
        }
    }
    if (!response.ok) {
        const message =
            (payload && typeof payload === "object"
                ? ((payload as { error?: { message?: unknown }; message?: unknown }).error?.message || (payload as { message?: unknown }).message)
                : payload) || i18n.t("apiErrors.httpFailed", { status: response.status });
        throw new Error(typeof message === "string" && message.trim() ? message : i18n.t("apiErrors.requestFailed"));
    }
    return payload;
}

async function requestDefaultTextTurn(
    config: ReturnType<typeof buildConnectionTestConfig>,
    prompt: string,
    signal: AbortSignal | undefined,
    onDelta?: (text: string) => void,
    onRequestStart?: (info: PluginRequestStart) => void,
) {
    const requestConfig = resolveModelRequestConfig(config, config.model || config.textModel);
    let url = "";
    let headers: Record<string, string> = {};
    let body: Record<string, unknown> = {};
    if (requestConfig.apiFormat === "gemini") {
        url = geminiGenerateUrl(requestConfig.baseUrl, requestConfig.model);
        headers = { "Content-Type": "application/json", "x-goog-api-key": requestConfig.apiKey };
        body = { contents: [{ role: "user", parts: [{ text: prompt }] }] };
    } else if (requestConfig.apiFormat === "anthropic") {
        url = anthropicApiUrl(requestConfig.baseUrl, "/messages");
        headers = anthropicHeaders(requestConfig.apiKey);
        body = { model: requestConfig.model, max_tokens: 256, messages: [{ role: "user", content: prompt }] };
    } else {
        url = buildApiUrl(requestConfig.baseUrl, "/chat/completions");
        headers = { "Content-Type": "application/json", Authorization: `Bearer ${requestConfig.apiKey}` };
        body = { model: requestConfig.model, messages: [{ role: "user", content: prompt }], stream: false };
    }
    onRequestStart?.({ method: "POST", url });
    const payload = await readUpstreamJson(await ttsFetch(url, { method: "POST", headers, body: JSON.stringify(body), signal }));
    const content =
        requestConfig.apiFormat === "gemini" ? geminiText(payload) : requestConfig.apiFormat === "anthropic" ? anthropicText(payload) : openaiText(payload);
    if (content) onDelta?.(content);
    return { content, usage: parseProviderUsage(payload) };
}

function withTestTimeout(signal?: AbortSignal) {
    const timeout = new AbortController();
    const merged = new AbortController();
    const abortMerged = () => merged.abort();
    const timer = setTimeout(() => timeout.abort(), CONNECTION_TEST_TIMEOUT_MS);
    if (signal?.aborted || timeout.signal.aborted) merged.abort();
    signal?.addEventListener("abort", abortMerged, { once: true });
    timeout.signal.addEventListener("abort", abortMerged, { once: true });
    return {
        signal: merged.signal,
        timedOut: () => timeout.signal.aborted && !signal?.aborted,
        dispose: () => {
            clearTimeout(timer);
            signal?.removeEventListener("abort", abortMerged);
        },
    };
}

export async function testModelConnection(input: ModelConnectionTestInput): Promise<ModelConnectionTestResult> {
    const fallbackPrompt = defaultConnectionPrompt(input.capability);
    const prompt = (input.prompt || fallbackPrompt).trim() || fallbackPrompt;
    const config = buildConnectionTestConfig(input);
    if (!config.baseUrl) throw new Error(i18n.t("apiErrors.baseUrlRequired"));
    if (!config.apiKey) throw new Error(i18n.t("apiErrors.apiKeyRequired"));
    if (!input.modelName.trim()) throw new Error(i18n.t("config.scriptEditor.modelRequired"));

    const startedAt = Date.now();
    const usedScript = Boolean(input.script.trim());
    const timeout = withTestTimeout(input.signal);
    const options = { signal: timeout.signal };

    try {
        if (input.capability === "text") {
            let streamed = "";
            let usage: TokenUsage | null = null;
            const onDelta = (text: string) => {
                streamed = text;
                input.onDelta?.(text);
            };
            if (usedScript) {
                const requestConfig = resolveModelRequestConfig(config, config.model || config.textModel);
                const pluginAnswer = await runModelPlugin<unknown>({
                    capability: "text",
                    script: input.script.trim(),
                    config: requestConfig,
                    messages: [{ role: "user", content: prompt }],
                    signal: timeout.signal,
                    onDelta,
                    onRequestStart: input.onRequestStart,
                    onHttpPayload: (payload) => {
                        usage = mergeUsage(usage, payload);
                    },
                });
                const content = pluginTextAnswer(pluginAnswer).trim();
                usage = parseProviderUsage(pluginAnswer) || usage;
                return {
                    ok: true,
                    durationMs: Date.now() - startedAt,
                    usedScript,
                    preview: previewText(content || streamed),
                    usage: usageOrEstimate(usage, prompt, content || streamed),
                };
            }
            const turn = await requestDefaultTextTurn(config, prompt, timeout.signal, onDelta, input.onRequestStart);
            return {
                ok: true,
                durationMs: Date.now() - startedAt,
                usedScript,
                preview: previewText(turn.content || streamed),
                usage: usageOrEstimate(turn.usage, prompt, turn.content || streamed),
            };
        }

        if (input.capability === "image") {
            const { requestGeneration } = await import("@canvas/services/api/image");
            const images = await requestGeneration(config, prompt, options);
            const media = imageConnectionMedia(images);
            return {
                ok: true,
                durationMs: Date.now() - startedAt,
                usedScript,
                preview: i18n.t("config.scriptEditor.imagePreview", { count: media.length || images.length }),
                usage: null,
                media,
            };
        }

        if (input.capability === "video") {
            const { requestVideoGeneration } = await import("@canvas/services/api/video");
            const video = await requestVideoGeneration(config, prompt, [], options);
            const media = videoConnectionMedia(video);
            return {
                ok: true,
                durationMs: Date.now() - startedAt,
                usedScript,
                preview: i18n.t("config.scriptEditor.videoPreview"),
                usage: null,
                media,
            };
        }

        let usage: TokenUsage | null = null;
        if (usedScript) {
            const result = await runModelPlugin({
                capability: "audio",
                script: input.script.trim(),
                config: { ...config, model: input.modelName.trim() },
                prompt,
                params: { voice: config.audioVoice, format: config.audioFormat, speed: config.audioSpeed, instructions: config.audioInstructions },
                signal: timeout.signal,
                onRequestStart: input.onRequestStart,
                onHttpPayload: (payload) => {
                    usage = mergeUsage(usage, payload);
                },
            });
            usage = parseProviderUsage(result) || usage;
            return {
                ok: true,
                durationMs: Date.now() - startedAt,
                usedScript,
                preview: i18n.t("config.scriptEditor.audioPreview"),
                usage,
            };
        }

        const { requestAudioGeneration } = await import("@canvas/services/api/audio");
        const blob = await requestAudioGeneration(config, prompt, options);
        return {
            ok: true,
            durationMs: Date.now() - startedAt,
            usedScript,
            preview: i18n.t("config.scriptEditor.audioPreviewBytes", { bytes: blob.size }),
            usage: null,
        };
    } catch (error) {
        if (timeout.timedOut()) {
            throw new Error(i18n.t("config.scriptEditor.testTimeout", { minutes: Math.round(CONNECTION_TEST_TIMEOUT_MS / 60_000) }));
        }
        throw error;
    } finally {
        timeout.dispose();
    }
}
