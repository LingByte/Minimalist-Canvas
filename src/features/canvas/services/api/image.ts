import axios from "axios";

import i18n from "@canvas/i18n";
import { buildApiUrl, resolveModelRequestConfig, resolveModelScript, type AiConfig, type ModelChannel } from "@canvas/stores/use-config-store";
import {
    fetchAnthropicModelIds,
    requestAnthropicMessages,
    toAnthropicTools,
    type AnthropicChatMessage,
} from "./anthropic";
import { normalizePluginImages, runModelPlugin } from "./model-plugin";
import { nanoid } from "nanoid";
import { dataUrlToFile } from "@canvas/lib/image-utils";
import { buildImageReferencePromptText } from "@canvas/lib/image-reference-prompt";
import {
    buildContractImagePrompt,
    CONTRACT_IMAGE_MAX_REFS,
    CONTRACT_IMAGE_TIMEOUT_MS,
    isContractImageModel,
    isGptImage2ContractModel,
    normalizeContractAspectRatio,
    normalizeContractQuality,
    normalizeContractResolution,
} from "@canvas/lib/contract-image";
import { imageToDataUrl } from "@canvas/services/image-storage";
import { ensurePublicImageUrls } from "@canvas/services/ensure-public-media";
import { apiFetch } from "./desktop-fetch";
import {
    buildUsageRequest,
    estimateTextTokens,
    parseProviderUsage,
    resolveUsageRequestPath,
    sanitizeUsageUrl,
    summarizeMessagesForUsage,
    trackUsageWithTokens,
    type TokenUsage,
    type UsageOrigin,
    type UsageRequestDetail,
} from "@canvas/services/usage-meter";
import type { ReferenceImage } from "@canvas/types/image";

const apiText = (key: string, options?: Record<string, unknown>) => i18n.t(`apiErrors.${key}`, options);

function usageOrigin(source?: "canvas" | "workbench"): UsageOrigin {
    if (source === "workbench") return "workbench";
    if (source === "canvas") return "canvas";
    return "other";
}

function imageUsageRequest(
    config: AiConfig,
    requestConfig: ReturnType<typeof resolveModelRequestConfig>,
    mode: "generate" | "edit",
    prompt: string,
    params: Array<string | number | boolean | null | undefined>,
): UsageRequestDetail | undefined {
    const script = resolveModelScript(config, config.model || config.imageModel);
    let path: string;
    if (script) {
        path = resolveUsageRequestPath(
            requestConfig.baseUrl,
            mode === "edit" ? "/images/edits" : "/images/generations",
            "plugin",
        );
    } else if (requestConfig.apiFormat === "gemini") {
        path = sanitizeUsageUrl(geminiApiUrl({ ...requestConfig, model: requestConfig.model }, "generateContent"));
    } else {
        path = resolveUsageRequestPath(
            requestConfig.baseUrl,
            mode === "edit" ? "/images/edits" : "/images/generations",
        );
    }
    return buildUsageRequest({
        method: "POST",
        path,
        prompt,
        params: [mode === "edit" ? "edit" : "generate", ...params],
    });
}

function textUsageRequest(
    config: AiConfig,
    requestConfig: ReturnType<typeof resolveModelRequestConfig>,
    messages: AiTextMessage[],
    response?: string,
): UsageRequestDetail | undefined {
    const script = resolveModelScript(config, config.model || config.textModel);
    const runnableScript = script && !/\/v1\/responses\b/.test(script) ? script : "";
    let path: string;
    if (runnableScript) {
        path = resolveUsageRequestPath(requestConfig.baseUrl, "/chat/completions", "plugin");
    } else if (requestConfig.apiFormat === "gemini") {
        path = sanitizeUsageUrl(geminiApiUrl({ ...requestConfig, model: requestConfig.model }, "streamGenerateContent"));
    } else if (requestConfig.apiFormat === "anthropic") {
        path = resolveUsageRequestPath(requestConfig.baseUrl || "https://api.anthropic.com", "/messages");
    } else {
        path = resolveUsageRequestPath(requestConfig.baseUrl, "/chat/completions");
    }
    return buildUsageRequest({
        method: "POST",
        path,
        prompt: summarizeMessagesForUsage(messages),
        response,
        params: [`messages=${messages.length}`],
    });
}

export type AiTextMessage = {
    role: "system" | "user" | "assistant";
    content: string | Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }>;
};

type ResponseToolCall = {
    id: string;
    type: "function";
    function: { name: string; arguments: string };
    thoughtSignature?: string;
};

export type AgentToolCall = ResponseToolCall;

type ResponseInputMessage =
    | AiTextMessage
    | { type: "function_call"; call_id: string; name: string; arguments: string; thoughtSignature?: string }
    | { role: "tool"; tool_call_id: string; content: string };

export type AgentApiMessage = ResponseInputMessage;

export type ResponseFunctionTool = {
    type: "function";
    function: {
        name: string;
        description?: string;
        parameters: Record<string, unknown>;
        strict?: boolean;
    };
};

export type ToolResponseResult = {
    content: string;
    toolCalls: ResponseToolCall[];
    usage?: TokenUsage | null;
};

type ToolChoice = "auto" | "required" | { type: "function"; name: string };
type ResponseMessageContent = AiTextMessage["content"] | string;
type ResponseInputContent = { type: "input_text"; text: string } | { type: "input_image"; image_url: string };
type ResponseInputItem =
    | { role: "system" | "user" | "assistant"; content: string | ResponseInputContent[] }
    | { type: "function_call"; call_id: string; name: string; arguments: string }
    | { type: "function_call_output"; call_id: string; output: string };
type ResponseApiToolDefinition = {
    type: "function";
    name: string;
    description?: string;
    parameters: Record<string, unknown>;
    strict?: boolean;
};
type ResponseApiOutputItem =
    | { type?: "message"; content?: Array<{ type?: string; text?: string }> }
    | { type?: "function_call"; id?: string; call_id?: string; name?: string; arguments?: string };
type ResponseApiPayload = {
    id?: string;
    output?: ResponseApiOutputItem[];
    output_text?: string;
    error?: { message?: string };
    code?: number;
    msg?: string;
};
type ResponseStreamState = { buffer: string; text: string; payload?: ResponseApiPayload; error?: string };

type ImageApiResponse = {
    data?: Array<Record<string, unknown>>;
    error?: { message?: string };
    code?: number;
    msg?: string;
};
type GeminiPart = {
    text?: string;
    inlineData?: { mimeType?: string; data?: string };
    inline_data?: { mime_type?: string; mimeType?: string; data?: string };
    fileData?: { mimeType?: string; fileUri?: string };
    functionCall?: { id?: string; name?: string; args?: Record<string, unknown> };
    functionResponse?: { id?: string; name?: string; response?: Record<string, unknown> };
    thoughtSignature?: string;
    thought_signature?: string;
};
type GeminiContent = { role?: "user" | "model"; parts: GeminiPart[] };
type GeminiPayload = {
    candidates?: Array<{ content?: { parts?: GeminiPart[] }; finishReason?: string }>;
    models?: Array<{ name?: string }>;
    error?: { message?: string };
    promptFeedback?: { blockReason?: string };
};
type GeminiStreamState = {
    buffer: string;
    text: string;
    toolCalls: ResponseToolCall[];
    usage?: TokenUsage | null;
    error?: string;
};
type RequestOptions = { signal?: AbortSignal; generationClientId?: string; generationSource?: "canvas" | "workbench"; generationAttemptId?: string };

const QUALITY_BASE: Record<string, number> = {
    low: 1024,
    medium: 2048,
    high: 2880,
    standard: 1024,
    hd: 2048,
};
const QUALITY_ALIASES: Record<string, string> = {
    "1k": "low",
    "2k": "medium",
    "4k": "high",
};
const DEFAULT_IMAGE_SHORT_SIDE = 1024;
const IMAGE_SIZE_STEP = 16;
const IMAGE_MIN_PIXELS = 655360;
const IMAGE_MAX_PIXELS = 8294400;
const IMAGE_MAX_EDGE = 3840;
const IMAGE_MAX_RATIO = 3;
const IMAGE_OUTPUT_FORMAT = "png";
const SEEDREAM_MIN_PIXELS = 3_686_400;
const SEEDREAM_FALLBACK_SIZE = "2048x2048";

const GEMINI_SUPPORTED_RATIOS = ["1:1", "1:4", "1:8", "2:3", "3:2", "3:4", "4:1", "4:3", "4:5", "5:4", "8:1", "9:16", "16:9", "21:9"];
const GEMINI_IMAGE_SIZE_BY_QUALITY: Record<string, string> = { low: "1K", medium: "2K", high: "4K", standard: "1K", hd: "2K" };

function normalizeQuality(quality: string) {
    const value = quality.trim().toLowerCase();
    const normalized = QUALITY_ALIASES[value] || value;
    return QUALITY_BASE[normalized] ? normalized : undefined;
}

/** Only "transparent" is forwarded; any other value (incl. empty) means keep the default opaque background. */
function normalizeBackground(background: string | undefined) {
    return background?.trim().toLowerCase() === "transparent" ? "transparent" : undefined;
}

/** Map "quality + ratio" to an explicit pixel dimension like "3840x2160". */
function resolveSize(quality: string | undefined, ratio: string): string {
    const parsedRatio = parseImageRatio(ratio);
    const basePixels = quality ? QUALITY_BASE[quality] : undefined;
    const isLandscape = parsedRatio.width >= parsedRatio.height;
    const longRatio = isLandscape ? parsedRatio.width / parsedRatio.height : parsedRatio.height / parsedRatio.width;
    let longSide: number;
    let shortSide: number;

    if (basePixels) {
        const targetPixels = basePixels * basePixels;
        const longSideRaw = Math.sqrt(targetPixels * longRatio);
        longSide = Math.floor(longSideRaw / IMAGE_SIZE_STEP) * IMAGE_SIZE_STEP;
        shortSide = Math.round(longSide / longRatio / IMAGE_SIZE_STEP) * IMAGE_SIZE_STEP;
    } else {
        shortSide = DEFAULT_IMAGE_SHORT_SIDE;
        longSide = Math.round((shortSide * longRatio) / IMAGE_SIZE_STEP) * IMAGE_SIZE_STEP;
    }

    const width = isLandscape ? longSide : shortSide;
    const height = isLandscape ? shortSide : longSide;
    validateImageSize(width, height);
    return `${width}x${height}`;
}

function parseRatioValue(value: string) {
    const parts = value.split(":");
    if (parts.length !== 2) throw new Error(apiText("invalidImageSizeFormat"));
    const w = Number(parts[0]);
    const h = Number(parts[1]);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) throw new Error(apiText("positiveImageRatio"));
    return { width: w, height: h };
}

function parseImageRatio(value: string) {
    const ratio = parseRatioValue(value);
    if (Math.max(ratio.width, ratio.height) / Math.min(ratio.width, ratio.height) > IMAGE_MAX_RATIO) throw new Error(apiText("imageRatioLimit"));
    return ratio;
}

function parseImageDimensions(value: string) {
    const match = value.match(/^(\d+)x(\d+)$/i);
    if (!match) return null;
    return { width: Number(match[1]), height: Number(match[2]) };
}

function validateImageSize(width: number, height: number) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) throw new Error(apiText("positiveImageDimensions"));
    if (width % IMAGE_SIZE_STEP !== 0 || height % IMAGE_SIZE_STEP !== 0) throw new Error(apiText("imageDimensionStep"));
    if (Math.max(width, height) > IMAGE_MAX_EDGE) throw new Error(apiText("imageEdgeLimit"));
    if (Math.max(width, height) / Math.min(width, height) > IMAGE_MAX_RATIO) throw new Error(apiText("imageRatioLimit"));
    const pixels = width * height;
    if (pixels < IMAGE_MIN_PIXELS || pixels > IMAGE_MAX_PIXELS) throw new Error(apiText("imagePixelLimit"));
}

function resolveRequestSize(quality: string | undefined, size: string, model?: string) {
    const value = size.trim();
    if (!value || value.toLowerCase() === "auto") return undefined;
    const dimensions = parseImageDimensions(value);
    if (dimensions) {
        const fitted = fitSeedreamDimensions(model, dimensions.width, dimensions.height);
        validateImageSize(fitted.width, fitted.height);
        return `${fitted.width}x${fitted.height}`;
    }
    if (value.includes(":")) {
        const resolved = resolveSize(quality, value);
        if (!isSeedreamImageModel(model)) return resolved;
        const fitted = parseImageDimensions(resolved);
        if (!fitted || fitted.width * fitted.height >= SEEDREAM_MIN_PIXELS) return resolved;
        return SEEDREAM_FALLBACK_SIZE;
    }
    throw new Error(apiText("invalidImageSizeFormat"));
}

function isSeedreamImageModel(model: string | undefined) {
    return (model || "").toLowerCase().includes("seedream");
}

function fitSeedreamDimensions(model: string | undefined, width: number, height: number) {
    if (!isSeedreamImageModel(model) || width * height >= SEEDREAM_MIN_PIXELS) return { width, height };
    return parseImageDimensions(SEEDREAM_FALLBACK_SIZE) || { width: 2048, height: 2048 };
}

function resolveGeminiImageConfig(config: AiConfig) {
    const value = config.size.trim();
    const dimensions = parseImageDimensions(value);
    const ratio = dimensions ? `${dimensions.width}:${dimensions.height}` : value;
    const aspectRatio = value && value.toLowerCase() !== "auto" ? closestGeminiAspectRatio(ratio) : undefined;
    const imageSize = supportsGeminiImageSize(config.model) ? resolveGeminiImageSize(config.quality, dimensions) : undefined;
    const image = { ...(aspectRatio ? { aspectRatio } : {}), ...(imageSize ? { imageSize } : {}) };
    return Object.keys(image).length ? { responseFormat: { image } } : {};
}

function closestGeminiAspectRatio(value: string) {
    const ratio = parseImageRatio(value);
    const target = ratio.width / ratio.height;
    return GEMINI_SUPPORTED_RATIOS.reduce((best, item) => {
        const current = parseRatioValue(item);
        const bestRatio = parseRatioValue(best);
        return Math.abs(current.width / current.height - target) < Math.abs(bestRatio.width / bestRatio.height - target) ? item : best;
    });
}

function resolveGeminiImageSize(quality: string, dimensions: { width: number; height: number } | null) {
    const normalizedQuality = normalizeQuality(quality);
    if (normalizedQuality) return GEMINI_IMAGE_SIZE_BY_QUALITY[normalizedQuality];
    if (!dimensions) return undefined;
    const edge = Math.max(dimensions.width, dimensions.height);
    if (edge <= 768) return "512";
    if (edge <= 1536) return "1K";
    if (edge <= 3072) return "2K";
    return "4K";
}

function supportsGeminiImageSize(model: string) {
    const value = model.toLowerCase();
    return value.includes("gemini-3") || value.includes("3.1") || value.includes("3-pro");
}

function resolveImageDataUrl(item: Record<string, unknown>) {
    // Prefer public URL (our CDN after ailingecho mirror) over inline b64.
    if (typeof item.url === "string" && item.url) {
        return item.url;
    }
    if (typeof item.b64_json === "string" && item.b64_json) {
        return `data:image/png;base64,${item.b64_json}`;
    }
    return null;
}

function parseImagePayload(payload: ImageApiResponse) {
    if (typeof payload.code === "number" && payload.code !== 0) {
        throw new Error(payload.msg || apiText("requestFailed"));
    }
    // Support data, images, and results response fields used by different APIs.
    const imageList = payload.data
        || (payload as Record<string, unknown>).images as Array<Record<string, unknown>> | undefined
        || (payload as Record<string, unknown>).results as Array<Record<string, unknown>> | undefined
        || [];
    const images =
        imageList
            .map(resolveImageDataUrl)
            .filter((value): value is string => Boolean(value))
            .map((dataUrl) => ({ id: nanoid(), dataUrl }));

    if (images.length === 0) {
        // Check whether the response contains data in an unrecognized format.
        const rawKeys = Object.keys(payload).filter((k) => k !== "code" && k !== "msg" && k !== "error");
        throw new Error(rawKeys.length > 0
            ? apiText("unknownImageResponse", { fields: rawKeys.join(", ") })
            : apiText("noImageReturned"));
    }

    return images;
}

function readApiErrorMessage(value: unknown): string {
    if (!value) return "";
    if (typeof value === "string") {
        // The value may be serialized JSON, such as error.message, or a plain-text error.
        try {
            const parsed = JSON.parse(value);
            const inner = readApiErrorMessage(parsed) || value;
            // Treat an empty parsed object such as "{}" as having no useful message.
            if (inner === value && typeof parsed === "object" && Object.keys(parsed).length === 0) return "";
            return inner;
        } catch {
            // Detect HTML error pages.
            if (/<[a-z][\s\S]*>/i.test(value)) return apiText("htmlError", { preview: `${value.slice(0, 80)}...` });
            return value;
        }
    }
    if (typeof value !== "object") return "";
    const payload = value as { msg?: unknown; message?: unknown; error?: unknown; detail?: unknown };
    // error may be a string or an object containing a message.
    const errorMsg =
        typeof payload.error === "string"
            ? payload.error
            : (payload.error as { message?: unknown })?.message;
    return (
        readApiErrorMessage(payload.msg) ||
        readApiErrorMessage(payload.message) ||
        readApiErrorMessage(errorMsg) ||
        readApiErrorMessage(payload.detail) ||
        ""
    );
}

function readAxiosError(error: unknown, fallback: string) {
    if (axios.isCancel(error)) return apiText("requestCanceled");
    if (axios.isAxiosError(error)) {
        if (!error.response && error.code === "ERR_NETWORK") return apiText("networkRequestFailed");
        const responseData = error.response?.data;
        // Prefer the API error from the response body.
        const apiMsg = readApiErrorMessage(responseData);
        if (apiMsg) return apiMsg;
        // Infer the error from the HTTP status when the response body has no usable message.
        const statusMsg = readStatusError(error.response?.status, fallback);
        if (statusMsg) return statusMsg;
        // Fall back to Axios's own error message.
        return error.message || fallback;
    }
    if (error instanceof DOMException && error.name === "AbortError") return apiText("requestCanceled");
    const message = error instanceof Error ? readApiErrorMessage(error.message) || error.message : "";
    if (/^(load failed|failed to fetch|networkerror when attempting to fetch resource\.?)$/i.test(message.trim())) {
        return apiText("streamInterrupted");
    }
    return message || fallback;
}

function readStatusError(status: number | undefined, fallback: string) {
    if (status === 401 || status === 403) return apiText("authenticationFailed");
    if (status === 429) return apiText("rateLimited");
    if (status === 404) return apiText("notFound");
    if (status === 502) return apiText("badGateway");
    if (status === 503) return apiText("serviceBusy");
    return status ? apiText("httpFailed", { status }) : fallback;
}

function withSystemPrompt(config: AiConfig, prompt: string) {
    const systemPrompt = config.systemPrompt.trim();
    return systemPrompt ? `${systemPrompt}\n\n${prompt}` : prompt;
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

function geminiBaseUrl(config: Pick<AiConfig, "baseUrl">) {
    const normalizedBaseUrl = config.baseUrl.trim().replace(/\/+$/, "");
    const lowerBaseUrl = normalizedBaseUrl.toLowerCase();
    return lowerBaseUrl.endsWith("/v1") || lowerBaseUrl.endsWith("/v1beta") ? normalizedBaseUrl : `${normalizedBaseUrl}/v1beta`;
}

function geminiModelName(model: string) {
    return model.trim().replace(/^models\//, "");
}

function geminiApiUrl(config: Pick<AiConfig, "baseUrl"> & { model?: string }, action?: "generateContent" | "streamGenerateContent") {
    const baseUrl = geminiBaseUrl(config);
    if (!action) return `${baseUrl}/models`;
    return `${baseUrl}/models/${encodeURIComponent(geminiModelName(config.model || ""))}:${action}`;
}

function geminiHeaders(config: Pick<AiConfig, "apiKey">) {
    return {
        "x-goog-api-key": config.apiKey,
        "Content-Type": "application/json",
    };
}

function withSystemMessage<T extends ResponseInputMessage>(config: AiConfig, messages: T[]): ResponseInputMessage[] {
    const systemPrompt = config.systemPrompt.trim();
    return systemPrompt ? [{ role: "system" as const, content: systemPrompt }, ...messages] : messages;
}

function toResponseInput(messages: ResponseInputMessage[]): ResponseInputItem[] {
    return messages.flatMap((message): ResponseInputItem[] => {
        if ("type" in message) return [message];
        if (message.role === "tool") return [{ type: "function_call_output", call_id: message.tool_call_id, output: message.content }];
        return [{ role: message.role, content: toResponseContent(message.content || "") }];
    });
}

function toResponseContent(content: ResponseMessageContent): string | ResponseInputContent[] {
    if (!Array.isArray(content)) return String(content || "");
    return content.map((item) => (item.type === "text" ? { type: "input_text" as const, text: item.text } : { type: "input_image" as const, image_url: item.image_url.url }));
}

function toResponseTool(tool: ResponseFunctionTool): ResponseApiToolDefinition {
    return {
        type: "function",
        name: tool.function.name,
        description: tool.function.description,
        parameters: tool.function.parameters,
        strict: tool.function.strict,
    };
}

function parseToolResponse(payload: ResponseApiPayload): ToolResponseResult {
    const output = payload.output || [];
    const content =
        payload.output_text ||
        output
            .flatMap((item) => (item.type === "message" ? item.content || [] : []))
            .map((item) => item.text || "")
            .join("");
    const toolCalls = output
        .filter((item): item is Extract<ResponseApiOutputItem, { type?: "function_call" }> => item.type === "function_call")
        .map((item) => ({
            id: item.call_id || item.id || "",
            type: "function" as const,
            function: { name: item.name || "", arguments: item.arguments || "{}" },
        }))
        .filter((item) => item.id && item.function.name);
    return { content, toolCalls };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function responseErrorMessage(value: unknown) {
    if (!isRecord(value)) return "";
    const error = isRecord(value.error) ? value.error : undefined;
    const response = isRecord(value.response) ? value.response : undefined;
    const responseError = response && isRecord(response.error) ? response.error : undefined;
    return stringValue(value.msg) || stringValue(error?.message) || stringValue(responseError?.message);
}

function stringValue(value: unknown) {
    return typeof value === "string" ? value : "";
}

function validateResponsePayload(payload: ResponseApiPayload) {
    if (typeof payload.code === "number" && payload.code !== 0) throw new Error(payload.msg || apiText("requestFailed"));
    if (payload.error?.message) throw new Error(payload.error.message);
}

function validateGeminiPayload(payload: GeminiPayload) {
    if (payload.error?.message) throw new Error(payload.error.message);
    if (payload.promptFeedback?.blockReason) throw new Error(apiText("geminiRejected", { reason: payload.promptFeedback.blockReason }));
}

async function readFetchError(response: Response, fallback: string) {
    const text = await response.text();
    if (!text) return enrichApiErrorMessage(readStatusError(response.status, fallback));
    try {
        return enrichApiErrorMessage(responseErrorMessage(JSON.parse(text)) || readStatusError(response.status, fallback));
    } catch {
        return enrichApiErrorMessage(text.slice(0, 300) || readStatusError(response.status, fallback));
    }
}

function consumeResponseStreamBlock(block: string, state: ResponseStreamState, onDelta?: (text: string) => void) {
    const data = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).replace(/^ /, ""))
        .join("\n")
        .trim();
    if (!data || data === "[DONE]") return;
    const event = JSON.parse(data) as Record<string, unknown>;
    const type = stringValue(event.type);
    const errorMessage = responseErrorMessage(event);
    if (errorMessage) state.error = errorMessage;
    if (type === "response.output_text.delta" && typeof event.delta === "string") {
        state.text += event.delta;
        onDelta?.(state.text);
    }
    if (type === "response.output_text.done" && !state.text && typeof event.text === "string") {
        state.text = event.text;
        onDelta?.(state.text);
    }
    if (type === "response.completed" && isRecord(event.response)) {
        state.payload = event.response as ResponseApiPayload;
    } else if (Array.isArray(event.output)) {
        state.payload = event as ResponseApiPayload;
    }
}

function consumeResponseStreamText(state: ResponseStreamState, text: string, onDelta?: (text: string) => void, flush = false) {
    state.buffer += text;
    for (;;) {
        const match = state.buffer.match(/\r?\n\r?\n/);
        if (!match) break;
        const index = match.index ?? 0;
        consumeResponseStreamBlock(state.buffer.slice(0, index), state, onDelta);
        state.buffer = state.buffer.slice(index + match[0].length);
    }
    if (flush && state.buffer.trim()) {
        consumeResponseStreamBlock(state.buffer, state, onDelta);
        state.buffer = "";
    }
}

async function requestStreamingResponse(config: AiConfig, body: Record<string, unknown>, onDelta?: (text: string) => void, options?: RequestOptions): Promise<ToolResponseResult> {
    const response = await apiFetch(aiApiUrl(config, "/responses"), {
        method: "POST",
        headers: { ...aiHeaders(config, "application/json"), Accept: "text/event-stream" },
        body: JSON.stringify({ ...body, stream: true }),
        signal: options?.signal,
    });
    if (!response.ok) throw new Error(await readFetchError(response, apiText("requestFailed")));
    if (!response.body) {
        const payload = (await response.json()) as ResponseApiPayload;
        validateResponsePayload(payload);
        return parseToolResponse(payload);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const state: ResponseStreamState = { buffer: "", text: "" };
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        consumeResponseStreamText(state, decoder.decode(value, { stream: true }), onDelta);
        if (state.error) throw new Error(state.error);
    }
    consumeResponseStreamText(state, decoder.decode(), onDelta, true);
    if (state.error) throw new Error(state.error);
    if (!state.payload) return { content: state.text, toolCalls: [] };
    validateResponsePayload(state.payload);
    const result = parseToolResponse(state.payload);
    return { ...result, content: state.text || result.content };
}

type ChatCompletionsStreamState = {
    buffer: string;
    text: string;
    error?: string;
    toolCalls: Map<number, ResponseToolCall>;
    usage?: TokenUsage | null;
};

type ChatCompletionMessage =
    | { role: "system" | "user" | "assistant"; content: ResponseMessageContent }
    | { role: "assistant"; content: null; tool_calls: ResponseToolCall[] }
    | { role: "tool"; tool_call_id: string; content: string };

/**
 * Convert internal messages to OpenAI chat/completions format.
 * Consecutive function_call items merge into one assistant tool_calls message
 * (OpenAI requires all parallel calls grouped before their tool results).
 */
function toChatCompletionsMessages(messages: ResponseInputMessage[]): ChatCompletionMessage[] {
    const result: ChatCompletionMessage[] = [];
    let pendingCalls: ResponseToolCall[] = [];
    const flushCalls = () => {
        if (!pendingCalls.length) return;
        result.push({ role: "assistant", content: null, tool_calls: pendingCalls });
        pendingCalls = [];
    };
    for (const message of messages) {
        if ("type" in message) {
            pendingCalls.push({
                id: message.call_id,
                type: "function",
                function: { name: message.name, arguments: message.arguments },
            });
            continue;
        }
        if (message.role === "tool") {
            flushCalls();
            result.push({ role: "tool", tool_call_id: message.tool_call_id, content: message.content });
            continue;
        }
        flushCalls();
        result.push({ role: message.role, content: message.content });
    }
    flushCalls();
    return result;
}

function consumeChatCompletionsStreamBlock(block: string, state: ChatCompletionsStreamState, onDelta?: (text: string) => void) {
    const data = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).replace(/^ /, ""))
        .join("\n")
        .trim();
    if (!data || data === "[DONE]") return;
    let event: Record<string, unknown>;
    try {
        event = JSON.parse(data) as Record<string, unknown>;
    } catch {
        return;
    }
    const errorMessage = responseErrorMessage(event);
    if (errorMessage) {
        state.error = errorMessage;
        return;
    }
    const usage = parseProviderUsage(event);
    if (usage) state.usage = { ...(state.usage || {}), ...usage };
    const choices = Array.isArray(event.choices) ? event.choices : [];
    for (const choice of choices) {
        if (!isRecord(choice)) continue;
        const delta = isRecord(choice.delta) ? choice.delta : undefined;
        const message = isRecord(choice.message) ? choice.message : undefined;
        const piece =
            (delta && typeof delta.content === "string" ? delta.content : "") ||
            (message && typeof message.content === "string" ? message.content : "");
        if (piece) {
            state.text += piece;
            onDelta?.(state.text);
        }
        // Streaming tool_calls: delta.tool_calls[] chunks indexed by `index`,
        // first chunk carries id/name, later chunks append to function.arguments.
        const toolCalls = (delta && Array.isArray(delta.tool_calls) ? delta.tool_calls : undefined)
            || (message && Array.isArray(message.tool_calls) ? message.tool_calls : undefined)
            || [];
        for (const raw of toolCalls) {
            if (!isRecord(raw)) continue;
            const index = typeof raw.index === "number" ? raw.index : 0;
            const fn = isRecord(raw.function) ? raw.function : {};
            const existing = state.toolCalls.get(index) || {
                id: typeof raw.id === "string" ? raw.id : `call_${index}`,
                type: "function" as const,
                function: { name: "", arguments: "" },
            };
            if (typeof raw.id === "string" && raw.id) existing.id = raw.id;
            if (typeof fn.name === "string" && fn.name) existing.function.name += fn.name;
            if (typeof fn.arguments === "string") existing.function.arguments += fn.arguments;
            state.toolCalls.set(index, existing);
        }
    }
}

function consumeChatCompletionsStreamText(state: ChatCompletionsStreamState, text: string, onDelta?: (text: string) => void, flush = false) {
    state.buffer += text;
    for (;;) {
        const match = state.buffer.match(/\r?\n\r?\n/);
        if (!match) break;
        const index = match.index ?? 0;
        consumeChatCompletionsStreamBlock(state.buffer.slice(0, index), state, onDelta);
        state.buffer = state.buffer.slice(index + match[0].length);
    }
    if (flush && state.buffer.trim()) {
        consumeChatCompletionsStreamBlock(state.buffer, state, onDelta);
        state.buffer = "";
    }
}

/** Prefer /v1/chat/completions — most NewAPI / OneAPI relays implement this; /v1/responses often returns "not implemented". */
async function requestStreamingChatCompletions(
    config: AiConfig,
    messages: ResponseInputMessage[],
    onDelta?: (text: string) => void,
    options?: RequestOptions,
    tools?: ResponseFunctionTool[],
    toolChoice?: ToolChoice,
): Promise<ToolResponseResult> {
    const response = await apiFetch(aiApiUrl(config, "/chat/completions"), {
        method: "POST",
        headers: { ...aiHeaders(config, "application/json"), Accept: "text/event-stream" },
        body: JSON.stringify({
            model: config.model,
            messages: toChatCompletionsMessages(messages),
            stream: true,
            stream_options: { include_usage: true },
            ...(tools?.length ? { tools, tool_choice: toolChoice ?? "auto" } : {}),
        }),
        signal: options?.signal,
    });
    if (!response.ok) throw new Error(await readFetchError(response, apiText("requestFailed")));
    if (!response.body) {
        const payload = (await response.json()) as Record<string, unknown>;
        const errorMessage = responseErrorMessage(payload);
        if (errorMessage) throw new Error(errorMessage);
        const choices = Array.isArray(payload.choices) ? payload.choices : [];
        const first = isRecord(choices[0]) ? choices[0] : undefined;
        const message = first && isRecord(first.message) ? first.message : undefined;
        const content = message && typeof message.content === "string" ? message.content : "";
        const toolCalls = message && Array.isArray(message.tool_calls)
            ? message.tool_calls
                  .filter((call): call is Record<string, unknown> & { function: { name: string; arguments: string } } => isRecord(call) && isRecord(call.function))
                  .map((call, index) => ({
                      id: typeof call.id === "string" && call.id ? call.id : `call_${index}`,
                      type: "function" as const,
                      function: { name: call.function.name || "", arguments: typeof call.function.arguments === "string" ? call.function.arguments : "{}" },
                  }))
            : [];
        return { content, toolCalls, usage: parseProviderUsage(payload) };
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const state: ChatCompletionsStreamState = { buffer: "", text: "", toolCalls: new Map() };
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        consumeChatCompletionsStreamText(state, decoder.decode(value, { stream: true }), onDelta);
        if (state.error) throw new Error(state.error);
    }
    consumeChatCompletionsStreamText(state, decoder.decode(), onDelta, true);
    if (state.error) throw new Error(state.error);
    return {
        content: state.text,
        toolCalls: [...state.toolCalls.values()].filter((call) => call.function.name),
        usage: state.usage || null,
    };
}

function enrichApiErrorMessage(message: string) {
    const trimmed = message.trim();
    if (!trimmed) return trimmed;
    if (/无效的令牌|invalid\s*(api[_\s-]?key|token)|incorrect api key|authentication/i.test(trimmed)) {
        return `${trimmed}（${apiText("invalidRelayTokenHint")}）`;
    }
    if (/not\s*implemented/i.test(trimmed)) {
        return `${trimmed}（${apiText("endpointNotImplementedHint")}）`;
    }
    return trimmed;
}

function toGeminiBody(config: AiConfig, messages: ResponseInputMessage[], extra?: Record<string, unknown>) {
    const systemText = [
        config.systemPrompt.trim(),
        ...messages.flatMap((message) => (!("type" in message) && message.role === "system" ? [geminiTextContent(message.content)] : [])),
    ]
        .filter(Boolean)
        .join("\n\n");
    const contents = toGeminiContents(messages.filter((message) => ("type" in message ? true : message.role !== "system")));
    return {
        contents,
        ...(systemText ? { systemInstruction: { parts: [{ text: systemText }] } } : {}),
        ...extra,
    };
}

function toGeminiContents(messages: ResponseInputMessage[]): GeminiContent[] {
    const callNameById = new Map<string, string>();
    return messages.flatMap((message): GeminiContent[] => {
        if ("type" in message) {
            callNameById.set(message.call_id, message.name);
            return [{ role: "model", parts: [{ functionCall: { id: message.call_id, name: message.name, args: jsonObject(message.arguments) }, ...(message.thoughtSignature ? { thoughtSignature: message.thoughtSignature } : {}) }] }];
        }
        if (message.role === "tool") {
            const name = callNameById.get(message.tool_call_id) || "tool_result";
            return [{ role: "user", parts: [{ functionResponse: { id: message.tool_call_id, name, response: { result: jsonValue(message.content) } } }] }];
        }
        return [{ role: message.role === "assistant" ? "model" : "user", parts: toGeminiParts(message.content) }];
    });
}

function toGeminiParts(content: ResponseMessageContent): GeminiPart[] {
    if (!Array.isArray(content)) return [{ text: String(content || "") }];
    return content.map((item) => (item.type === "text" ? { text: item.text } : toGeminiImagePart(item.image_url.url)));
}

function toGeminiImagePart(url: string): GeminiPart {
    const match = url.match(/^data:([^;,]+);base64,(.+)$/);
    if (match) return { inlineData: { mimeType: match[1], data: match[2] } };
    return { fileData: { fileUri: url, mimeType: "image/png" } };
}

function geminiTextContent(content: ResponseMessageContent) {
    if (!Array.isArray(content)) return String(content || "");
    return content.map((item) => (item.type === "text" ? item.text : item.image_url.url)).join("\n");
}

function jsonObject(value: string): Record<string, unknown> {
    const parsed = jsonValue(value);
    return isRecord(parsed) ? parsed : {};
}

function jsonValue(value: string): unknown {
    try {
        return JSON.parse(value);
    } catch {
        return value;
    }
}

function toGeminiToolOptions(tools: ResponseFunctionTool[], toolChoice: ToolChoice) {
    if (!tools.length) return {};
    const functionDeclarations = tools.map((tool) => ({
        name: tool.function.name,
        description: tool.function.description,
        parameters: tool.function.parameters,
    }));
    const functionCallingConfig =
        typeof toolChoice === "object"
            ? { mode: "ANY", allowedFunctionNames: [toolChoice.name] }
            : { mode: toolChoice === "required" ? "ANY" : "AUTO" };
    return {
        tools: [{ functionDeclarations }],
        toolConfig: { functionCallingConfig },
    };
}

async function requestGeminiStreamingResponse(config: AiConfig, body: Record<string, unknown>, onDelta?: (text: string) => void, options?: RequestOptions): Promise<ToolResponseResult> {
    const response = await apiFetch(`${geminiApiUrl(config, "streamGenerateContent")}?alt=sse`, {
        method: "POST",
        headers: geminiHeaders(config),
        body: JSON.stringify(body),
        signal: options?.signal,
    });
    if (!response.ok) throw new Error(await readFetchError(response, apiText("requestFailed")));
    if (!response.body) {
        const payload = (await response.json()) as GeminiPayload;
        return parseGeminiToolResponse(payload);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const state: GeminiStreamState = { buffer: "", text: "", toolCalls: [] };
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        consumeGeminiStreamText(state, decoder.decode(value, { stream: true }), onDelta);
        if (state.error) throw new Error(state.error);
    }
    consumeGeminiStreamText(state, decoder.decode(), onDelta, true);
    if (state.error) throw new Error(state.error);
    return { content: state.text, toolCalls: state.toolCalls, usage: state.usage || null };
}

function consumeGeminiStreamText(state: GeminiStreamState, text: string, onDelta?: (text: string) => void, flush = false) {
    state.buffer += text;
    for (;;) {
        const match = state.buffer.match(/\r?\n\r?\n/);
        if (!match) break;
        const index = match.index ?? 0;
        consumeGeminiStreamBlock(state.buffer.slice(0, index), state, onDelta);
        state.buffer = state.buffer.slice(index + match[0].length);
    }
    if (flush && state.buffer.trim()) {
        consumeGeminiStreamBlock(state.buffer, state, onDelta);
        state.buffer = "";
    }
}

function consumeGeminiStreamBlock(block: string, state: GeminiStreamState, onDelta?: (text: string) => void) {
    const data = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).replace(/^ /, ""))
        .join("\n")
        .trim();
    if (!data || data === "[DONE]") return;
    const payload = JSON.parse(data) as GeminiPayload;
    const result = parseGeminiToolResponse(payload);
    if (result.content) {
        state.text += result.content;
        onDelta?.(state.text);
    }
    state.toolCalls.push(...result.toolCalls);
    if (result.usage) state.usage = { ...(state.usage || {}), ...result.usage };
}

function parseGeminiToolResponse(payload: GeminiPayload): ToolResponseResult {
    validateGeminiPayload(payload);
    const parts = payload.candidates?.flatMap((candidate) => candidate.content?.parts || []) || [];
    const content = parts.map((part) => part.text || "").join("");
    const toolCalls = parts
        .map((part) => part.functionCall)
        .filter((call): call is NonNullable<GeminiPart["functionCall"]> => Boolean(call?.name))
        .map((call) => {
            const part = parts.find((item) => item.functionCall === call);
            const thoughtSignature = part?.thoughtSignature || part?.thought_signature;
            return {
                id: call.id || nanoid(),
                type: "function" as const,
                function: { name: call.name || "", arguments: JSON.stringify(call.args || {}) },
                ...(thoughtSignature ? { thoughtSignature } : {}),
            };
        });
    return { content, toolCalls, usage: parseProviderUsage(payload) };
}

async function requestGeminiImages(config: AiConfig, prompt: string, references: ReferenceImage[], count: number, options?: RequestOptions) {
    const requests = Array.from({ length: count }, () => requestGeminiImagesOnce(config, prompt, references, options));
    return (await Promise.all(requests)).flat();
}

async function requestGeminiImagesOnce(config: AiConfig, prompt: string, references: ReferenceImage[], options?: RequestOptions) {
    const parts: GeminiPart[] = [{ text: prompt }];
    for (const image of references) {
        parts.push(toGeminiImagePart(await imageToDataUrl(image)));
    }
    const response = await axios.post<GeminiPayload>(
        geminiApiUrl(config, "generateContent"),
        {
            ...toGeminiBody(config, [{ role: "user", content: prompt }], { generationConfig: { responseModalities: ["TEXT", "IMAGE"], ...resolveGeminiImageConfig(config) } }),
            contents: [{ role: "user", parts }],
        },
        { headers: geminiHeaders(config), signal: options?.signal, timeout: CONTRACT_IMAGE_TIMEOUT_MS },
    );
    return parseGeminiImagePayload(response.data);
}

function parseGeminiImagePayload(payload: GeminiPayload) {
    validateGeminiPayload(payload);
    const images =
        payload.candidates
            ?.flatMap((candidate) => candidate.content?.parts || [])
            .map((part) => {
                const inlineData = part.inlineData || (part.inline_data ? { mimeType: part.inline_data.mimeType || part.inline_data.mime_type, data: part.inline_data.data } : undefined);
                if (inlineData?.data) return `data:${inlineData.mimeType || "image/png"};base64,${inlineData.data}`;
                return part.fileData?.fileUri || null;
            })
            .filter((value): value is string => Boolean(value))
            .map((dataUrl) => ({ id: nanoid(), dataUrl })) || [];
    if (!images.length) throw new Error(apiText("geminiNoImage"));
    return images;
}

export async function requestGeneration(config: AiConfig, prompt: string, options?: RequestOptions) {
    const requestConfig = resolveModelRequestConfig(config, config.model || config.imageModel);
    const n = Math.max(1, Math.min(15, Math.floor(Math.abs(Number(config.count)) || 1)));
    const startedAt = Date.now();
    try {
        const images = await runImageGeneration(requestConfig, config, prompt, n, options);
        trackUsageWithTokens({
            capability: "image",
            model: requestConfig.model,
            origin: usageOrigin(options?.generationSource),
            status: "success",
            durationMs: Date.now() - startedAt,
            units: images.length,
            unitKind: "count",
            request: imageUsageRequest(config, requestConfig, "generate", prompt, [
                `n=${images.length}`,
                config.size,
                config.quality,
                config.imageResolution,
                config.background,
            ]),
        });
        return images;
    } catch (error) {
        trackUsageWithTokens({
            capability: "image",
            model: requestConfig.model,
            origin: usageOrigin(options?.generationSource),
            status: "failed",
            durationMs: Date.now() - startedAt,
            units: n,
            unitKind: "count",
            request: imageUsageRequest(config, requestConfig, "generate", prompt, [
                `n=${n}`,
                config.size,
                config.quality,
                config.imageResolution,
                config.background,
            ]),
            error: error instanceof Error ? error.message : String(error),
        });
        throw error;
    }
}

async function runImageGeneration(
    requestConfig: ReturnType<typeof resolveModelRequestConfig>,
    config: AiConfig,
    prompt: string,
    n: number,
    options?: RequestOptions,
) {
    const script = resolveModelScript(config, config.model || config.imageModel);
    if (script) {
        const quality = normalizeQuality(config.quality);
        const requestSize = resolveRequestSize(quality, config.size, requestConfig.model);
        const background = normalizeBackground(config.background);
        try {
            const result = await runModelPlugin({
                capability: "image",
                script,
                config: requestConfig,
                prompt: withSystemPrompt(requestConfig, prompt),
                images: [],
                params: { size: requestSize, quality, count: n, ...(background ? { background } : {}) },
                signal: options?.signal,
            });
            return normalizePluginImages(result).map((dataUrl) => ({ id: nanoid(), dataUrl }));
        } catch (error) {
            throw new Error(readAxiosError(error, apiText("requestFailed")));
        }
    }
    if (requestConfig.apiFormat === "anthropic") {
        throw new Error(apiText("anthropicImageUnsupported"));
    }
    if (requestConfig.apiFormat === "gemini") {
        try {
            return await requestGeminiImages(requestConfig, prompt, [], n, options);
        } catch (error) {
            throw new Error(readAxiosError(error, apiText("requestFailed")));
        }
    }
    if (isContractImageModel(requestConfig.model)) {
        try {
            return await requestContractGeneration(requestConfig, config, prompt, options);
        } catch (error) {
            throw new Error(readAxiosError(error, apiText("requestFailed")));
        }
    }
    const quality = normalizeQuality(config.quality);
    const requestSize = resolveRequestSize(quality, config.size, requestConfig.model);
    const background = normalizeBackground(config.background);
    const bodyBase = {
        model: requestConfig.model,
        prompt: withSystemPrompt(requestConfig, prompt),
        n,
        ...(quality ? { quality } : {}),
        ...(requestSize ? { size: requestSize } : {}),
        ...(background ? { background } : {}),
    };
    try {
        return await postOpenAiImageGeneration(requestConfig, {
            ...bodyBase,
            response_format: "b64_json",
            output_format: IMAGE_OUTPUT_FORMAT,
        }, options);
    } catch (error) {
        const message = readAxiosError(error, apiText("requestFailed"));
        if (isUnsupportedResponseFormatError(message)) {
            try {
                return await postOpenAiImageGeneration(requestConfig, bodyBase, options);
            } catch (retryError) {
                throw new Error(readAxiosError(retryError, message));
            }
        }
        throw new Error(message);
    }
}

export async function requestEdit(config: AiConfig, prompt: string, references: ReferenceImage[], mask?: ReferenceImage, options?: RequestOptions) {
    const requestConfig = resolveModelRequestConfig(config, config.model || config.imageModel);
    const n = Math.max(1, Math.min(15, Math.floor(Math.abs(Number(config.count)) || 1)));
    const startedAt = Date.now();
    try {
        const images = await requestEditUnmetered(config, prompt, references, mask, options);
        trackUsageWithTokens({
            capability: "image",
            model: requestConfig.model,
            origin: usageOrigin(options?.generationSource),
            status: "success",
            durationMs: Date.now() - startedAt,
            units: images.length,
            unitKind: "count",
            request: imageUsageRequest(config, requestConfig, "edit", prompt, [
                `refs=${references.length}`,
                mask ? "mask" : null,
                `n=${images.length}`,
                config.size,
                config.quality,
                config.imageResolution,
            ]),
        });
        return images;
    } catch (error) {
        trackUsageWithTokens({
            capability: "image",
            model: requestConfig.model,
            origin: usageOrigin(options?.generationSource),
            status: "failed",
            durationMs: Date.now() - startedAt,
            units: n,
            unitKind: "count",
            request: imageUsageRequest(config, requestConfig, "edit", prompt, [
                `refs=${references.length}`,
                mask ? "mask" : null,
                `n=${n}`,
                config.size,
                config.quality,
                config.imageResolution,
            ]),
            error: error instanceof Error ? error.message : String(error),
        });
        throw error;
    }
}

async function requestEditUnmetered(config: AiConfig, prompt: string, references: ReferenceImage[], mask?: ReferenceImage, options?: RequestOptions) {
    const requestConfig = resolveModelRequestConfig(config, config.model || config.imageModel);
    const n = Math.max(1, Math.min(15, Math.floor(Math.abs(Number(config.count)) || 1)));
    // Local-first uploads may still be blob:; promote every ref to a public cloud URL before calling upstream.
    const resolvedReferences = references.length
        ? await ensurePublicImageUrls(references, { signal: options?.signal })
        : references;
    const requestPrompt = buildImageReferencePromptText(prompt, resolvedReferences);
    const script = resolveModelScript(config, config.model || config.imageModel);
    if (script) {
        const quality = normalizeQuality(config.quality);
        const requestSize = resolveRequestSize(quality, config.size, requestConfig.model);
        const background = normalizeBackground(config.background);
        const refs = await Promise.all(resolvedReferences.map((image) => imageToDataUrl(image)));
        try {
            const result = await runModelPlugin({
                capability: "image",
                script,
                config: requestConfig,
                prompt: withSystemPrompt(requestConfig, requestPrompt),
                images: refs,
                params: { size: requestSize, quality, count: n, ...(background ? { background } : {}) },
                signal: options?.signal,
            });
            return normalizePluginImages(result).map((dataUrl) => ({ id: nanoid(), dataUrl }));
        } catch (error) {
            throw new Error(readAxiosError(error, apiText("requestFailed")));
        }
    }
    if (requestConfig.apiFormat === "anthropic") {
        throw new Error(apiText("anthropicImageUnsupported"));
    }
    if (requestConfig.apiFormat === "gemini") {
        if (mask) throw new Error(apiText("geminiMaskUnsupported"));
        try {
            return await requestGeminiImages(requestConfig, requestPrompt, resolvedReferences, n, options);
        } catch (error) {
            throw new Error(readAxiosError(error, apiText("requestFailed")));
        }
    }
    if (isContractImageModel(requestConfig.model)) {
        if (mask) throw new Error(apiText("requestFailed"));
        try {
            return await requestContractEdit(requestConfig, config, prompt, resolvedReferences, options);
        } catch (error) {
            throw new Error(readAxiosError(error, apiText("requestFailed")));
        }
    }

    const quality = normalizeQuality(config.quality);
    const requestSize = resolveRequestSize(quality, config.size, requestConfig.model);
    const background = normalizeBackground(config.background);
    const formData = new FormData();
    formData.set("model", requestConfig.model);
    formData.set("prompt", withSystemPrompt(requestConfig, requestPrompt));
    formData.set("n", String(n));
    formData.set("response_format", "b64_json");
    formData.set("output_format", IMAGE_OUTPUT_FORMAT);
    if (quality) {
        formData.set("quality", quality);
    }
    if (requestSize) {
        formData.set("size", requestSize);
    }
    if (background) {
        formData.set("background", background);
    }
    const files = await Promise.all(resolvedReferences.map(async (image) => dataUrlToFile({ ...image, dataUrl: await imageToDataUrl(image) })));
    files.forEach((file) => formData.append("image", file));
    if (mask) formData.set("mask", dataUrlToFile(mask));

    try {
        const response = await axios.post<ImageApiResponse>(aiApiUrl(requestConfig, "/images/edits"), formData, { headers: aiHeaders(requestConfig), signal: options?.signal, timeout: CONTRACT_IMAGE_TIMEOUT_MS });
        const images = parseImagePayload(response.data);
        return images;
    } catch (error) {
        const message = readAxiosError(error, apiText("requestFailed"));
        if (!mask && isGenerationsOnlyEndpointError(message)) {
            try {
                return await requestGenerationWithPublicRefs(requestConfig, config, requestPrompt, resolvedReferences, n, options);
            } catch (fallbackError) {
                throw new Error(readAxiosError(fallbackError, message));
            }
        }
        throw new Error(message);
    }
}

async function requestContractGeneration(requestConfig: AiConfig, config: AiConfig, prompt: string, options?: RequestOptions) {
    const body = buildContractImageBody(requestConfig, config, withSystemPrompt(requestConfig, prompt), []);
    const response = await axios.post<ImageApiResponse>(aiApiUrl(requestConfig, "/images/generations"), body, {
        headers: aiHeaders(requestConfig, "application/json", { "Idempotency-Key": nanoid() }),
        signal: options?.signal,
        timeout: CONTRACT_IMAGE_TIMEOUT_MS,
    });
    return parseImagePayload(response.data);
}

async function requestContractEdit(
    requestConfig: AiConfig,
    config: AiConfig,
    prompt: string,
    references: ReferenceImage[],
    options?: RequestOptions,
) {
    const resolved = await ensurePublicImageUrls(references.slice(0, CONTRACT_IMAGE_MAX_REFS), { signal: options?.signal });
    const publicRefs = resolved.map((image) => image.url || image.dataUrl).filter((url): url is string => Boolean(url));
    if (!publicRefs.length) throw new Error(apiText("noImageReturned"));
    const body = buildContractImageBody(
        requestConfig,
        config,
        withSystemPrompt(requestConfig, buildContractImagePrompt(prompt, publicRefs.length)),
        publicRefs,
    );
    try {
        const response = await axios.post<ImageApiResponse>(aiApiUrl(requestConfig, "/images/edits"), body, {
            headers: aiHeaders(requestConfig, "application/json", { "Idempotency-Key": nanoid() }),
            signal: options?.signal,
            timeout: CONTRACT_IMAGE_TIMEOUT_MS,
        });
        return parseImagePayload(response.data);
    } catch (error) {
        const message = readAxiosError(error, apiText("requestFailed"));
        if (!isGenerationsOnlyEndpointError(message)) throw new Error(message);
        const response = await axios.post<ImageApiResponse>(aiApiUrl(requestConfig, "/images/generations"), body, {
            headers: aiHeaders(requestConfig, "application/json", { "Idempotency-Key": nanoid() }),
            signal: options?.signal,
            timeout: CONTRACT_IMAGE_TIMEOUT_MS,
        });
        return parseImagePayload(response.data);
    }
}

async function requestGenerationWithPublicRefs(
    requestConfig: AiConfig,
    config: AiConfig,
    prompt: string,
    references: ReferenceImage[],
    n: number,
    options?: RequestOptions,
) {
    const quality = normalizeQuality(config.quality);
    const requestSize = resolveRequestSize(quality, config.size, requestConfig.model);
    const background = normalizeBackground(config.background);
    const resolved = references.length
        ? await ensurePublicImageUrls(references.slice(0, CONTRACT_IMAGE_MAX_REFS), { signal: options?.signal })
        : [];
    const publicRefs = resolved.map((image) => image.url || image.dataUrl).filter((url): url is string => Boolean(url));
    if (references.length && !publicRefs.length) {
        throw new Error(apiText("referenceImageUploadRequired"));
    }
    // Generations-only upstream models (e.g. lec-ac-image-*) often reject response_format.
    return postOpenAiImageGeneration(
        requestConfig,
        {
            model: requestConfig.model,
            prompt: withSystemPrompt(requestConfig, prompt),
            n,
            ...(quality ? { quality } : {}),
            ...(requestSize ? { size: requestSize } : {}),
            ...(background ? { background } : {}),
            ...(publicRefs.length ? { images: publicRefs } : {}),
        },
        options,
    );
}

async function postOpenAiImageGeneration(
    requestConfig: AiConfig,
    body: Record<string, unknown>,
    options?: RequestOptions,
) {
    const response = await axios.post<ImageApiResponse>(aiApiUrl(requestConfig, "/images/generations"), body, {
        headers: aiHeaders(requestConfig, "application/json"),
        signal: options?.signal,
        timeout: CONTRACT_IMAGE_TIMEOUT_MS,
    });
    return parseImagePayload(response.data);
}

function isGenerationsOnlyEndpointError(message: string) {
    return /only available through\s+POST\s+\/v1\/images\/generations/i.test(message);
}

function isUnsupportedResponseFormatError(message: string) {
    return /response_format\s+is\s+not\s+supported/i.test(message);
}

function buildContractImageBody(requestConfig: AiConfig, config: AiConfig, prompt: string, images: string[]) {
    const resolution = normalizeContractResolution(config.imageResolution);
    const aspectRatio = normalizeContractAspectRatio(config.size, requestConfig.model);
    const body: Record<string, unknown> = {
        model: requestConfig.model,
        prompt,
        n: 1,
        resolution,
        aspect_ratio: aspectRatio,
        response_format: "url",
    };
    if (isGptImage2ContractModel(requestConfig.model)) {
        body.quality = normalizeContractQuality(config.quality);
    }
    if (images.length) body.images = images;
    return body;
}

export function pluginTextAnswer(result: unknown) {
    if (typeof result === "string") return result;
    if (result && typeof result === "object") {
        const row = result as Record<string, unknown>;
        if (typeof row.text === "string") return row.text;
        if (typeof row.content === "string") return row.content;
    }
    return String(result ?? "");
}

export async function requestImageQuestionTurn(
    config: AiConfig,
    messages: AiTextMessage[],
    onDelta: (text: string) => void,
    options?: RequestOptions,
): Promise<{ content: string; usage: TokenUsage | null }> {
    const requestConfig = resolveModelRequestConfig(config, config.model || config.textModel);
    const script = resolveModelScript(config, config.model || config.textModel);
    const startedAt = Date.now();
    const promptChars = messages.reduce((sum, message) => sum + (typeof message.content === "string" ? message.content.length : 64), 0);
    // Skip legacy /v1/responses scripts — most NewAPI relays return 500 / "not implemented".
    const runnableScript = script && !/\/v1\/responses\b/.test(script) ? script : "";
    try {
        let answer = "";
        let usage: TokenUsage | null | undefined;
        if (runnableScript) {
            const pluginAnswer = await runModelPlugin<unknown>({
                capability: "text",
                script: runnableScript,
                config: requestConfig,
                messages: withSystemMessage(requestConfig, messages),
                signal: options?.signal,
                onDelta,
                onHttpPayload: (payload) => {
                    const next = parseProviderUsage(payload);
                    if (next) usage = usage ? { ...usage, ...next } : next;
                },
            });
            answer = pluginTextAnswer(pluginAnswer).trim() || apiText("noContent");
            usage = parseProviderUsage(pluginAnswer) || usage;
            if (answer === apiText("noContent")) onDelta(answer);
        } else if (requestConfig.apiFormat === "gemini") {
            const turn = await requestGeminiStreamingResponse(requestConfig, toGeminiBody(requestConfig, messages), onDelta, options);
            answer = turn.content || apiText("noContent");
            usage = turn.usage;
            if (answer === apiText("noContent")) onDelta(answer);
        } else if (requestConfig.apiFormat === "anthropic") {
            const turn = await requestAnthropicMessages(
                requestConfig,
                toAnthropicChatMessages(withSystemMessage(requestConfig, messages)),
                [],
                onDelta,
                { signal: options?.signal },
            );
            answer = turn.content || apiText("noContent");
            usage = turn.usage;
            if (answer === apiText("noContent")) onDelta(answer);
        } else {
            const turn = await requestStreamingChatCompletions(requestConfig, withSystemMessage(requestConfig, messages), onDelta, options);
            answer = turn.content || apiText("noContent");
            usage = turn.usage;
            if (answer === apiText("noContent")) onDelta(answer);
        }
        trackUsageWithTokens({
            capability: "text",
            model: requestConfig.model,
            origin: usageOrigin(options?.generationSource),
            status: "success",
            durationMs: Date.now() - startedAt,
            tokens: usage || estimateTextTokens(promptChars, answer.length),
            request: textUsageRequest(config, requestConfig, messages, answer),
        });
        return { content: answer, usage: usage || estimateTextTokens(promptChars, answer.length) };
    } catch (error) {
        const message = enrichApiErrorMessage(readAxiosError(error, apiText("requestFailed")));
        trackUsageWithTokens({
            capability: "text",
            model: requestConfig.model,
            origin: usageOrigin(options?.generationSource),
            status: "failed",
            durationMs: Date.now() - startedAt,
            error: message,
            tokens: estimateTextTokens(promptChars, 0),
            request: textUsageRequest(config, requestConfig, messages),
        });
        throw new Error(message);
    }
}

export async function requestImageQuestion(config: AiConfig, messages: AiTextMessage[], onDelta: (text: string) => void, options?: RequestOptions) {
    const turn = await requestImageQuestionTurn(config, messages, onDelta, options);
    return turn.content;
}

/**
 * Agent chat turn with tool support.
 * messages may include function_call / tool-result entries produced by previous rounds.
 * Returns final text plus any tool calls the model requested.
 */
export async function requestAgentChatCompletion(
    config: AiConfig,
    messages: ResponseInputMessage[],
    tools: ResponseFunctionTool[],
    onDelta: (text: string) => void,
    options?: RequestOptions,
): Promise<ToolResponseResult> {
    const requestConfig = resolveModelRequestConfig(config, config.model || config.textModel);
    const script = resolveModelScript(config, config.model || config.textModel);
    const runnableScript = script && !/\/v1\/responses\b/.test(script) ? script : "";
    if (runnableScript) {
        // Model-plugin scripts do not support tools; degrade to a plain text turn.
        const textOnly = messages.flatMap((message): AiTextMessage[] => ("type" in message || message.role === "tool" ? [] : [message]));
        const answer = await runModelPlugin<string>({
            capability: "text",
            script: runnableScript,
            config: requestConfig,
            messages: withSystemMessage(requestConfig, textOnly),
            signal: options?.signal,
            onDelta,
        });
        return { content: String(answer ?? ""), toolCalls: [] };
    }
    try {
        if (requestConfig.apiFormat === "gemini") {
            return await requestGeminiStreamingResponse(
                requestConfig,
                toGeminiBody(requestConfig, messages, toGeminiToolOptions(tools, "auto")),
                onDelta,
                options,
            );
        }
        if (requestConfig.apiFormat === "anthropic") {
            const turn = await requestAnthropicMessages(
                requestConfig,
                toAnthropicChatMessages(withSystemMessage(requestConfig, messages)),
                toAnthropicTools(tools),
                onDelta,
                { signal: options?.signal },
            );
            return {
                content: turn.content,
                toolCalls: turn.toolCalls.map((call) => ({
                    id: call.id,
                    type: "function" as const,
                    function: { name: call.name, arguments: call.arguments },
                })),
            };
        }
        return await requestStreamingChatCompletions(
            requestConfig,
            withSystemMessage(requestConfig, messages),
            onDelta,
            options,
            tools,
            "auto",
        );
    } catch (error) {
        throw new Error(enrichApiErrorMessage(readAxiosError(error, apiText("requestFailed"))));
    }
}

export async function fetchImageModels(config: Pick<AiConfig, "baseUrl" | "apiKey" | "apiFormat">) {
    // Local-first: call the channel Base URL directly (no site /api/canvas/fetch-models proxy).
    if (!config.baseUrl.trim()) throw new Error(apiText("baseUrlRequired"));
    if (!config.apiKey.trim()) throw new Error(apiText("apiKeyRequired"));
    try {
        const models =
            config.apiFormat === "gemini"
                ? await fetchGeminiModelIds(config)
                : config.apiFormat === "anthropic"
                  ? await fetchAnthropicModelIds(config)
                  : await fetchOpenAIModelIds(config);
        return models.sort((a, b) => a.localeCompare(b));
    } catch (error) {
        throw new Error(readAxiosError(error, apiText("modelReadFailed")));
    }
}

function toAnthropicChatMessages(messages: ResponseInputMessage[]): AnthropicChatMessage[] {
    const result: AnthropicChatMessage[] = [];
    let pendingCalls: Array<{ id: string; name: string; arguments: string }> = [];
    const flushCalls = (textContent?: AiTextMessage["content"]) => {
        if (!pendingCalls.length) {
            if (textContent !== undefined) result.push({ role: "assistant", content: textContent });
            return;
        }
        result.push({
            role: "assistant",
            content: textContent ?? null,
            tool_calls: pendingCalls,
        });
        pendingCalls = [];
    };
    for (const message of messages) {
        if ("type" in message) {
            pendingCalls.push({ id: message.call_id, name: message.name, arguments: message.arguments });
            continue;
        }
        if (message.role === "tool") {
            flushCalls();
            result.push({ role: "tool", tool_call_id: message.tool_call_id, content: message.content });
            continue;
        }
        if (message.role === "assistant") {
            flushCalls(message.content);
            continue;
        }
        flushCalls();
        result.push({ role: message.role, content: message.content });
    }
    flushCalls();
    return result;
}

export async function fetchChannelModels(channel: ModelChannel) {
    return fetchImageModels({ baseUrl: channel.baseUrl, apiKey: channel.apiKey, apiFormat: channel.apiFormat });
}

async function fetchOpenAIModelIds(config: Pick<AiConfig, "baseUrl" | "apiKey">) {
    const payload = await fetchUpstreamJson(buildApiUrl(config.baseUrl, "/models"), {
        Authorization: `Bearer ${config.apiKey}`,
    });
    return parseOpenAIModelIds(payload);
}

async function fetchGeminiModelIds(config: Pick<AiConfig, "baseUrl" | "apiKey">) {
    const payload = await fetchUpstreamJson(geminiApiUrl(config), geminiHeaders(config));
    return parseGeminiModelIds(payload);
}

async function fetchUpstreamJson(url: string, headers: Record<string, string>) {
    const { isTauri } = await import("@canvas/services/fs-store");
    // Desktop: plugin-http bypasses webview CORS against arbitrary provider hosts.
    if (isTauri()) {
        const { fetch: tauriFetch } = await import("@tauri-apps/plugin-http");
        const response = await tauriFetch(url, { method: "GET", headers });
        if (!response.ok) {
            const text = await response.text().catch(() => "");
            throw new Error(readStatusError(response.status, text.slice(0, 200) || apiText("modelReadFailed")));
        }
        return response.json();
    }

    const response = await axios.get(url, { headers });
    return response.data;
}

function parseOpenAIModelIds(payload: unknown) {
    if (!payload || typeof payload !== "object") return [] as string[];
    const data = (payload as { data?: unknown }).data;
    if (!Array.isArray(data)) return [] as string[];
    return data
        .map((item) => {
            if (typeof item === "string") return item.trim();
            if (item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string") {
                return (item as { id: string }).id.trim();
            }
            return "";
        })
        .filter(Boolean);
}

function parseGeminiModelIds(payload: unknown) {
    if (!payload || typeof payload !== "object") return [] as string[];
    const models = (payload as { models?: unknown }).models;
    if (!Array.isArray(models)) return [] as string[];
    return models
        .map((item) => {
            if (typeof item === "string") return geminiModelName(item);
            if (item && typeof item === "object" && typeof (item as { name?: unknown }).name === "string") {
                return geminiModelName((item as { name: string }).name);
            }
            return "";
        })
        .filter(Boolean);
}

const defaultGeminiConfig: Pick<AiConfig, "baseUrl" | "apiKey" | "apiFormat" | "model" | "systemPrompt"> = {
    baseUrl: "https://generativelanguage.googleapis.com",
    apiKey: "",
    apiFormat: "gemini",
    model: "",
    systemPrompt: "",
};
