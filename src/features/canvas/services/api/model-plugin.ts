import type { AxiosRequestConfig } from "axios";

import { VIDEO_POLL_INTERVAL_MS, VIDEO_POLL_TIMEOUT_MS } from "@canvas/constant/video-generation";
import i18n from "@canvas/i18n";
import { buildApiUrl, type AiConfig, type ModelCapability } from "@canvas/stores/use-config-store";

export type PluginRequestStart = { method: string; url: string };

type RequestOptions = { signal?: AbortSignal; onRequestStart?: (info: PluginRequestStart) => void };

export type PluginHttpOptions = {
    headers?: Record<string, string>;
    params?: Record<string, unknown>;
    responseType?: "json" | "blob" | "text" | "arraybuffer";
};

export type PluginHttp = {
    url: (path: string) => string;
    post: (path: string, body?: unknown, options?: PluginHttpOptions) => Promise<unknown>;
    get: (path: string, options?: PluginHttpOptions) => Promise<unknown>;
};

export type PluginPollOptions = { intervalMs?: number; timeoutMs?: number };

export type RunPluginArgs = {
    capability: ModelCapability;
    script: string;
    config: AiConfig;
    prompt?: string;
    images?: string[];
    videos?: string[];
    audios?: string[];
    messages?: unknown[];
    params?: Record<string, unknown>;
    signal?: AbortSignal;
    onDelta?: (text: string) => void;
    /** Raw upstream JSON from http/request, used to pick up token usage during tests. */
    onHttpPayload?: (payload: unknown) => void;
    /** Fired as soon as the script issues an HTTP call. */
    onRequestStart?: (info: PluginRequestStart) => void;
};

function pluginHeaders(extra?: Record<string, string>, hasJsonBody = false): Record<string, string> {
    const headers: Record<string, string> = {};
    if (hasJsonBody) headers["Content-Type"] = "application/json";
    return { ...headers, ...extra };
}

function pluginUrl(config: AiConfig, path: string) {
    if (/^https?:/i.test(path)) return path;
    return buildApiUrl(config.baseUrl, path.startsWith("/") ? path : `/${path}`);
}

function stripRequestIds(message: string) {
    return message
        .replace(/\s*\((?:request id|request_id):\s*[^)]+\)/gi, "")
        .replace(/\s+/g, " ")
        .trim();
}

/** Turn raw provider / script failures into a short user-facing explanation. */
export function formatModelCallError(message: string) {
    const cleaned = stripRequestIds(message.replace(/^模型调用脚本执行失败：/, "").replace(/^Model request script failed:\s*/i, ""));
    if (!cleaned) return i18n.t("apiErrors.requestFailed");
    if (
        cleaned.startsWith("上游没有实现") ||
        cleaned.startsWith("API Key 无效") ||
        cleaned.startsWith("当前账号无权") ||
        cleaned.startsWith("The provider does not implement") ||
        cleaned.startsWith("The API key was rejected") ||
        cleaned.startsWith("This account cannot use")
    ) {
        return cleaned;
    }
    if (/not\s*implemented/i.test(cleaned)) return i18n.t("modelPlugin.endpointNotImplemented", { detail: cleaned });
    if (/无效的令牌|invalid\s*(api[_\s-]?key|token)|incorrect api key|authentication/i.test(cleaned)) {
        return i18n.t("modelPlugin.invalidToken", { detail: cleaned });
    }
    if (/无权访问|permission|not allowed|access denied|forbidden/i.test(cleaned)) {
        return i18n.t("modelPlugin.noModelAccess", { detail: cleaned });
    }
    return cleaned;
}

function flattenHeaders(headers: AxiosRequestConfig["headers"]): Record<string, string> {
    const next: Record<string, string> = {};
    if (!headers) return next;
    const raw =
        typeof (headers as { toJSON?: () => Record<string, unknown> }).toJSON === "function"
            ? (headers as { toJSON: () => Record<string, unknown> }).toJSON()
            : (headers as Record<string, unknown>);
    for (const [key, value] of Object.entries(raw)) {
        if (value == null || typeof value === "object") continue;
        next[key] = String(value);
    }
    return next;
}

function appendParams(url: string, params: unknown) {
    if (!params) return url;
    const search = new URLSearchParams();
    if (params instanceof URLSearchParams) {
        params.forEach((value, key) => search.append(key, value));
    } else if (typeof params === "object") {
        for (const [key, value] of Object.entries(params as Record<string, unknown>)) {
            if (value == null) continue;
            if (Array.isArray(value)) value.forEach((item) => search.append(key, String(item)));
            else search.append(key, String(value));
        }
    }
    const query = search.toString();
    if (!query) return url;
    return `${url}${url.includes("?") ? "&" : "?"}${query}`;
}

function requestBody(data: unknown, headers: Record<string, string>): BodyInit | undefined {
    if (data == null) return undefined;
    if (typeof data === "string" || data instanceof FormData || data instanceof Blob || data instanceof ArrayBuffer || ArrayBuffer.isView(data) || data instanceof URLSearchParams) {
        return data as BodyInit;
    }
    if (!headers["Content-Type"] && !headers["content-type"]) headers["Content-Type"] = "application/json";
    return JSON.stringify(data);
}

function readPluginError(status: number, payload: unknown) {
    if (typeof payload === "string" && payload.trim()) return payload.trim().slice(0, 300);
    if (payload && typeof payload === "object") {
        const record = payload as { error?: unknown; message?: unknown; msg?: unknown };
        const nested = record.error && typeof record.error === "object" ? (record.error as { message?: unknown }).message : record.error;
        const message = [record.message, record.msg, nested].find((item) => typeof item === "string" && item.trim());
        if (typeof message === "string") return message;
    }
    return i18n.t("apiErrors.httpFailed", { status });
}

async function readPluginPayload(response: Response, responseType?: string) {
    const buffer = await response.arrayBuffer();
    if (responseType === "arraybuffer") return buffer;
    if (responseType === "blob") {
        return new Blob([buffer], { type: response.headers.get("content-type") || undefined });
    }
    const text = new TextDecoder().decode(buffer);
    if (responseType === "text") return text;
    if (!text) return null;
    try {
        return JSON.parse(text) as unknown;
    } catch {
        return text;
    }
}

/** Desktop uses plugin-http so model scripts are not blocked by webview CORS. */
async function pluginHttpRequest(requestConfig: AxiosRequestConfig & { url: string }, options?: RequestOptions) {
    const method = (requestConfig.method || "get").toUpperCase();
    const url = appendParams(requestConfig.url, requestConfig.params);
    const headers = flattenHeaders(requestConfig.headers);
    options?.onRequestStart?.({ method, url });
    const { ttsFetch } = await import("./tts/http");
    const init: RequestInit = { method, headers, signal: options?.signal };
    if (method !== "GET" && method !== "HEAD") {
        const body = requestBody(requestConfig.data, headers);
        if (body !== undefined) init.body = body;
    }
    const response = await ttsFetch(url, init);
    const data = await readPluginPayload(response, requestConfig.responseType);
    if (!response.ok) throw new Error(readPluginError(response.status, data));
    return data;
}

function wrapPluginHttp(http: PluginHttp, onHttpPayload?: (payload: unknown) => void): PluginHttp {
    if (!onHttpPayload) return http;
    return {
        url: http.url,
        post: async (path, body, opts) => {
            const data = await http.post(path, body, opts);
            onHttpPayload(data);
            return data;
        },
        get: async (path, opts) => {
            const data = await http.get(path, opts);
            onHttpPayload(data);
            return data;
        },
    };
}

function wrapPluginRequest(
    request: ReturnType<typeof createPluginRequest>,
    onHttpPayload?: (payload: unknown) => void,
) {
    if (!onHttpPayload) return request;
    return async (requestConfig: Parameters<typeof request>[0]) => {
        const data = await request(requestConfig);
        onHttpPayload(data);
        return data;
    };
}

function createPluginHttp(config: AiConfig, options?: RequestOptions): PluginHttp {
    const run = async (method: "get" | "post", path: string, body: unknown, opts?: PluginHttpOptions) => {
        const isForm = typeof FormData !== "undefined" && body instanceof FormData;
        return pluginHttpRequest(
            {
                method,
                url: pluginUrl(config, path),
                data: method === "post" ? body : undefined,
                params: opts?.params,
                headers: pluginHeaders({ Authorization: `Bearer ${config.apiKey}`, ...opts?.headers }, method === "post" && !isForm && body !== undefined),
                responseType: opts?.responseType || "json",
            },
            options,
        );
    };
    return {
        url: (path) => pluginUrl(config, path),
        post: (path, body, opts) => run("post", path, body, opts),
        get: (path, opts) => run("get", path, undefined, opts),
    };
}

/** Raw request with no automatic auth header — the script controls method, url, headers, body entirely. */
function createPluginRequest(config: AiConfig, options?: RequestOptions) {
    return async (requestConfig: AxiosRequestConfig & { url: string }) => {
        return pluginHttpRequest({ ...requestConfig, url: pluginUrl(config, requestConfig.url) }, options);
    };
}

function sleep(ms: number, signal?: AbortSignal) {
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

function createPoll(signal?: AbortSignal) {
    return async function poll<T, R>(request: () => Promise<T>, extract: (value: T) => R | null | undefined | false, options?: PluginPollOptions): Promise<R> {
        const intervalMs = options?.intervalMs ?? VIDEO_POLL_INTERVAL_MS;
        const timeoutMs = options?.timeoutMs ?? VIDEO_POLL_TIMEOUT_MS;
        const deadline = performance.now() + timeoutMs;
        for (;;) {
            if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
            const result = extract(await request());
            if (result !== null && result !== undefined && result !== false) return result;
            if (performance.now() >= deadline) throw new Error(i18n.t("modelPlugin.pollTimeout"));
            await sleep(intervalMs, signal);
        }
    };
}

/**
 * Run a user-authored model call script as an async function body with flat locals (see PLUGIN_VARIABLES):
 *   prompt / images / messages / params        — request input
 *   model / baseUrl / apiKey / systemPrompt / reasoningEffort     — current channel and text settings
 *   http / request / poll / sleep / signal / onDelta    — request helpers
 * The script must `return` the result; each caller normalizes it to its capability's shape.
 */
export async function runModelPlugin<T = unknown>(args: RunPluginArgs): Promise<T> {
    const { config } = args;
    const http = wrapPluginHttp(createPluginHttp(config, { signal: args.signal, onRequestStart: args.onRequestStart }), args.onHttpPayload);
    const request = wrapPluginRequest(createPluginRequest(config, { signal: args.signal, onRequestStart: args.onRequestStart }), args.onHttpPayload);
    const poll = createPoll(args.signal);
    const runner = new Function(
        "prompt",
        "images",
        "videos",
        "audios",
        "messages",
        "params",
        "model",
        "baseUrl",
        "apiKey",
        "systemPrompt",
        "reasoningEffort",
        "http",
        "request",
        "poll",
        "sleep",
        "signal",
        "onDelta",
        `"use strict"; return (async () => {\n${args.script}\n})();`,
    ) as (...fnArgs: unknown[]) => Promise<T>;
    try {
        return await runner(
            args.prompt || "",
            args.images || [],
            args.videos || [],
            args.audios || [],
            args.messages || [],
            args.params || {},
            config.model,
            config.baseUrl,
            config.apiKey,
            config.systemPrompt || "",
            config.reasoningEffort,
            http,
            request,
            poll,
            (ms: number) => sleep(ms, args.signal),
            args.signal,
            args.onDelta,
        );
    } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") throw error;
        if (error instanceof Error && error.name === "CanceledError") throw error;
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(formatModelCallError(message));
    }
}

export type PluginVariable = { name: string; type: string; desc: string; capabilities?: ModelCapability[] };

/** Documentation surface shown in the script editor. */
export function getPluginVariables(): PluginVariable[] {
    return [
        { name: "prompt", type: "string", desc: i18n.t("modelPlugin.variables.prompt"), capabilities: ["image", "video", "audio"] },
        { name: "images", type: "string[]", desc: i18n.t("modelPlugin.variables.images"), capabilities: ["image", "video"] },
        { name: "videos", type: "string[]", desc: i18n.t("modelPlugin.variables.videos"), capabilities: ["video"] },
        { name: "audios", type: "string[]", desc: i18n.t("modelPlugin.variables.audios"), capabilities: ["video"] },
        { name: "messages", type: "{ role, content }[]", desc: i18n.t("modelPlugin.variables.messages"), capabilities: ["text"] },
        { name: "params", type: "object", desc: i18n.t("modelPlugin.variables.params") },
        { name: "model", type: "string", desc: i18n.t("modelPlugin.variables.model") },
        { name: "baseUrl", type: "string", desc: i18n.t("modelPlugin.variables.baseUrl") },
        { name: "apiKey", type: "string", desc: i18n.t("modelPlugin.variables.apiKey") },
        { name: "systemPrompt", type: "string", desc: i18n.t("modelPlugin.variables.systemPrompt") },
        { name: "reasoningEffort", type: '"auto" | "low" | "medium" | "high" | "xhigh"', desc: i18n.t("modelPlugin.variables.reasoningEffort"), capabilities: ["text"] },
        { name: "http", type: "object", desc: i18n.t("modelPlugin.variables.http") },
        { name: "request", type: "function", desc: i18n.t("modelPlugin.variables.request") },
        { name: "poll", type: "function", desc: i18n.t("modelPlugin.variables.poll") },
        { name: "sleep", type: "function", desc: i18n.t("modelPlugin.variables.sleep") },
        { name: "signal", type: "AbortSignal", desc: i18n.t("modelPlugin.variables.signal") },
        { name: "onDelta", type: "function", desc: i18n.t("modelPlugin.variables.onDelta"), capabilities: ["text"] },
    ];
}

export function getPluginReturn(capability: ModelCapability) {
    return i18n.t(`modelPlugin.returns.${capability}`);
}

export type PluginTemplate = { label: string; script: string };

export function getPluginTemplates(): Record<ModelCapability, PluginTemplate[]> {
    return {
    image: [
        {
            label: i18n.t("modelPlugin.templates.openai"),
            script: `// ${i18n.t("modelPlugin.templates.imageOpenai")}
// ${i18n.t("modelPlugin.templates.availableImage")}
if (images.length === 0) {
  // ${i18n.t("modelPlugin.templates.textToImage")}
  const data = await request({
    method: "post",
    url: \`\${baseUrl}/v1/images/generations\`,
    headers: { "Content-Type": "application/json", Authorization: \`Bearer \${apiKey}\` },
    data: { model, prompt, n: params.count, size: params.size, response_format: "b64_json" },
  });
  return (data.data || []).map((item) => item.b64_json ? \`data:image/png;base64,\${item.b64_json}\` : item.url);
}

// ${i18n.t("modelPlugin.templates.imageToImage")}
const form = new FormData();
form.set("model", model);
form.set("prompt", prompt);
form.set("n", String(params.count));
form.set("response_format", "b64_json");
for (const dataUrl of images) {
  form.append("image", await (await fetch(dataUrl)).blob(), "ref.png");
}
const edited = await request({
  method: "post",
  url: \`\${baseUrl}/v1/images/edits\`,
  headers: { Authorization: \`Bearer \${apiKey}\` }, // ${i18n.t("modelPlugin.templates.formDataHeader")}
  data: form,
});
return (edited.data || []).map((item) => item.b64_json ? \`data:image/png;base64,\${item.b64_json}\` : item.url);`,
        },
        {
            label: i18n.t("modelPlugin.templates.gemini"),
            script: `// ${i18n.t("modelPlugin.templates.imageGemini")}
// ${i18n.t("modelPlugin.templates.availableImageGemini")}
const parts = [{ text: prompt }];
for (const dataUrl of images) {
  const match = dataUrl.match(/^data:([^;]+);base64,(.*)$/);
  if (match) parts.push({ inline_data: { mime_type: match[1], data: match[2] } });
}
const data = await request({
  method: "post",
  url: \`\${baseUrl}/v1beta/models/\${model}:generateContent\`,
  headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
  data: { contents: [{ role: "user", parts }], generationConfig: { responseModalities: ["IMAGE"] } },
});
return (data.candidates || [])
  .flatMap((c) => c.content?.parts || [])
  .map((p) => p.inlineData || p.inline_data)
  .filter(Boolean)
  .map((img) => \`data:\${img.mimeType || img.mime_type || "image/png"};base64,\${img.data}\`);`,
        },
    ],
    video: [
        {
            label: i18n.t("modelPlugin.templates.openai"),
            script: `// ${i18n.t("modelPlugin.templates.videoOpenai")}
const headers = { "Content-Type": "application/json", Authorization: \`Bearer \${apiKey}\` };
const task = await request({
  method: "post",
  url: \`\${baseUrl}/v1/videos\`,
  headers,
  data: {
    model,
    prompt,
    seconds: params.seconds,
    ...(images.length === 1 ? { image: images[0] } : images.length > 1 ? { images } : {}),
    ...(videos.length ? { videos } : {}),
    ...(audios.length ? { audios } : {}),
  },
});
return await poll(
  () => request({ method: "get", url: \`\${baseUrl}/v1/videos/\${task.id}\`, headers }),
  (state) => state.status === "completed" ? { url: state.result_url || state.url || state.video_url } : null,
  { intervalMs: 5000, timeoutMs: 3600000 },
);`,
        },
        {
            label: i18n.t("modelPlugin.templates.gemini"),
            script: `// ${i18n.t("modelPlugin.templates.videoGemini")}
// ${i18n.t("modelPlugin.templates.availableVideoGemini")}
const headers = { "Content-Type": "application/json", "x-goog-api-key": apiKey };
const instance = { prompt };
const first = images[0] && images[0].match(/^data:([^;]+);base64,(.*)$/);
if (first) instance.image = { bytesBase64Encoded: first[2], mimeType: first[1] };
const op = await request({
  method: "post",
  url: \`\${baseUrl}/v1beta/models/\${model}:predictLongRunning\`,
  headers,
  data: { instances: [instance], parameters: { aspectRatio: params.ratio } },
});
return await poll(
  () => request({ method: "get", url: \`\${baseUrl}/v1beta/\${op.name}\`, headers }),
  (state) => {
    if (!state.done) return null;
    const uri = state.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri;
    if (!uri) throw new Error(${JSON.stringify(i18n.t("modelPlugin.templates.geminiNoVideoUri"))});
    return { url: uri.includes("key=") ? uri : \`\${uri}\${uri.includes("?") ? "&" : "?"}key=\${apiKey}\` };
  },
  { intervalMs: 5000, timeoutMs: 3600000 },
);`,
        },
    ],
    audio: [
        {
            label: i18n.t("modelPlugin.templates.openai"),
            script: `// ${i18n.t("modelPlugin.templates.audioOpenai")}
return await request({
  method: "post",
  url: \`\${baseUrl}/v1/audio/speech\`,
  headers: { "Content-Type": "application/json", Authorization: \`Bearer \${apiKey}\` },
  responseType: "blob",
  data: { model, input: prompt, voice: params.voice, response_format: params.format, speed: Number(params.speed) },
});`,
        },
        {
            label: i18n.t("modelPlugin.templates.gemini"),
            script: `// ${i18n.t("modelPlugin.templates.audioGemini")}
// ${i18n.t("modelPlugin.templates.availableAudioGemini")}
const data = await request({
  method: "post",
  url: \`\${baseUrl}/v1beta/models/\${model}:generateContent\`,
  headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
  data: {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: params.voice } } },
    },
  },
});
const audio = data.candidates?.[0]?.content?.parts?.map((p) => p.inlineData || p.inline_data).find(Boolean);
if (!audio?.data) throw new Error(${JSON.stringify(i18n.t("modelPlugin.templates.geminiNoAudio"))});
return { data: audio.data };`,
        },
    ],
    text: [
        {
            label: i18n.t("modelPlugin.templates.openai"),
            script: `// ${i18n.t("modelPlugin.templates.textOpenai")}
const data = await request({
  method: "post",
  url: \`\${baseUrl}/v1/chat/completions\`,
  headers: { "Content-Type": "application/json", Authorization: \`Bearer \${apiKey}\` },
  data: {
    model,
    messages,
    stream: false,
  },
});
const text = data.choices?.[0]?.message?.content || "";
onDelta(text);
return text;`,
        },
        {
            label: i18n.t("modelPlugin.templates.gemini"),
            script: `// ${i18n.t("modelPlugin.templates.textGemini")}
// ${i18n.t("modelPlugin.templates.availableTextGemini")}
const contents = messages
  .filter((m) => m.role !== "system")
  .map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] }));
const data = await request({
  method: "post",
  url: \`\${baseUrl}/v1beta/models/\${model}:generateContent\`,
  headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
  data: { contents, ...(systemPrompt ? { systemInstruction: { parts: [{ text: systemPrompt }] } } : {}) },
});
const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
onDelta(text);
return text;`,
        },
        {
            label: i18n.t("modelPlugin.templates.anthropic"),
            script: `// ${i18n.t("modelPlugin.templates.textAnthropic")}
// ${i18n.t("modelPlugin.templates.availableTextAnthropic")}
const system = systemPrompt || messages.filter((m) => m.role === "system").map((m) => m.content).join("\\n\\n");
const anthropicMessages = messages
  .filter((m) => m.role !== "system")
  .map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content }));
const data = await request({
  method: "post",
  url: \`\${baseUrl}/v1/messages\`,
  headers: {
    "Content-Type": "application/json",
    "x-api-key": apiKey,
    Authorization: \`Bearer \${apiKey}\`,
    "anthropic-version": "2023-06-01",
  },
  data: {
    model,
    max_tokens: 8192,
    ...(system ? { system } : {}),
    messages: anthropicMessages,
  },
});
const text = (data.content || []).filter((p) => p.type === "text").map((p) => p.text || "").join("") || "";
onDelta(text);
return text;`,
        },
    ],
    };
}

/** Normalize whatever an image script returns into the app's generated-image shape. */
export function normalizePluginImages(result: unknown): string[] {
    const items = Array.isArray(result) ? result : [result];
    const urls = items
        .map((item) => {
            if (typeof item === "string") return item;
            if (item && typeof item === "object") {
                const record = item as Record<string, unknown>;
                if (typeof record.dataUrl === "string") return record.dataUrl;
                if (typeof record.url === "string") return record.url;
                if (typeof record.b64_json === "string") return `data:image/png;base64,${record.b64_json}`;
            }
            return "";
        })
        .filter(Boolean);
    if (!urls.length) throw new Error(i18n.t("modelPlugin.noImages"));
    return urls;
}
