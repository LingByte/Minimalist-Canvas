import { useMemo } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { nanoid } from "nanoid";

import i18n from "@canvas/i18n";
import { localForageStorage } from "@canvas/lib/localforage-storage";
import {
    defaultObjectStorageConfig,
    type ObjectStorageConfig,
} from "@canvas/lib/object-storage/types";
import {
    createTtsEngine,
    normalizeTtsEngines,
    resolveTtsEngine,
    type TtsEngine,
    type TtsVendor,
} from "@canvas/lib/tts-engines";
import { DEFAULT_TTS_VOICE_ID, migrateLegacyAudioVoiceId } from "@canvas/lib/tts-voices";

export type { ObjectStorageConfig, ObjectStorageProvider } from "@canvas/lib/object-storage/types";
export { defaultObjectStorageConfig, OBJECT_STORAGE_PROVIDERS, isObjectStorageConfigured } from "@canvas/lib/object-storage/types";
export type { TtsEngine, TtsVendor } from "@canvas/lib/tts-engines";
export {
    TTS_VENDORS,
    TTS_VENDOR_META,
    createTtsEngine,
    normalizeTtsEngines,
    resolveTtsEngine,
    isTtsEngineReady,
    ttsVendorMeta,
} from "@canvas/lib/tts-engines";
export {
    DEFAULT_TTS_VOICE_ID,
    listTtsVoices,
    resolveTtsVoice,
    ttsVoiceLabel,
    hasReadyTtsChannel,
    resolveVoiceRuntime,
} from "@canvas/lib/tts-voices";

export type ApiCallFormat = "openai" | "gemini" | "anthropic";
export type ModelCapability = "image" | "video" | "text" | "audio";
export type ReasoningEffort = "auto" | "low" | "medium" | "high" | "xhigh";

export type ChannelModel = {
    name: string;
    capability: ModelCapability;
    script?: string;
    /** Model metadata note from pricing / model admin (shown beside the name). */
    description?: string;
};

export type ModelChannel = {
    id: string;
    name: string;
    baseUrl: string;
    apiKey: string;
    apiFormat: ApiCallFormat;
    models: ChannelModel[];
};

export type AiConfig = {
    channelMode: "remote" | "local";
    baseUrl: string;
    apiKey: string;
    apiFormat: ApiCallFormat;
    channels: ModelChannel[];
    serverUrl: string;
    model: string;
    imageModel: string;
    videoModel: string;
    textModel: string;
    audioModel: string;
    audioVoice: string;
    audioFormat: string;
    audioSpeed: string;
    audioInstructions: string;
    /** Native TTS engines (separate from LLM channels) — credentials only. */
    ttsEngines: TtsEngine[];
    /** @deprecated Kept for migrate; runtime selects channels by voice vendor. */
    ttsEngineId: string;
    /** Builtin catalog voice id (`vendor:upstreamId`) used by canvas audio generation. */
    ttsVoiceId: string;
    videoSeconds: string;
    vquality: string;
    videoGenerateAudio: string;
    videoWatermark: string;
    systemPrompt: string;
    reasoningEffort: ReasoningEffort;
    models: string[];
    quality: string;
    size: string;
    imageResolution: string;
    background: string;
    count: string;
    canvasImageCount: string;
    customDataDir: string;
};

export type WebdavSyncConfig = {
    url: string;
    username: string;
    password: string;
    directory: string;
    lastSyncedAt: string;
};
export type ConfigTabKey =
    | "channels"
    | "preferences"
    | "creative"
    | "skill-bindings"
    | "watermark"
    | "tts"
    | "prompt-sources"
    | "local-storage"
    | "object-storage"
    | "webdav";

const CHANNEL_MODEL_SEPARATOR = "::";
const CONFIG_STORE_KEY = "minimalist-canvas:ai_config_store";
const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com";
const ANTHROPIC_BASE_URL = "https://api.anthropic.com";

export const defaultConfig: AiConfig = {
    channelMode: "local",
    baseUrl: "",
    apiKey: "",
    apiFormat: "openai",
    serverUrl: "",
    channels: [
        {
            id: "default",
            name: i18n.t("config.channels.defaultName"),
            baseUrl: "",
            apiKey: "",
            apiFormat: "openai",
            models: [],
        },
    ],
    model: "",
    imageModel: "",
    videoModel: "",
    textModel: "",
    audioModel: "",
    audioVoice: "alloy",
    audioFormat: "mp3",
    audioSpeed: "1",
    audioInstructions: "",
    ttsEngines: [],
    ttsEngineId: "",
    ttsVoiceId: DEFAULT_TTS_VOICE_ID,
    videoSeconds: "6",
    vquality: "720",
    videoGenerateAudio: "true",
    videoWatermark: "false",
    systemPrompt: "",
    reasoningEffort: "auto",
    models: [],
    quality: "auto",
    size: "1:1",
    imageResolution: "2K",
    background: "",
    count: "1",
    canvasImageCount: "1",
    customDataDir: "",
};

export const defaultWebdavSyncConfig: WebdavSyncConfig = {
    url: "",
    username: "",
    password: "",
    directory: "minimalist-canvas",
    lastSyncedAt: "",
};

type ConfigStore = {
    config: AiConfig;
    webdav: WebdavSyncConfig;
    objectStorage: ObjectStorageConfig;
    isConfigOpen: boolean;
    configTab: ConfigTabKey;
    shouldPromptContinue: boolean;
    updateConfig: <K extends keyof AiConfig>(key: K, value: AiConfig[K]) => void;
    updateWebdavConfig: <K extends keyof WebdavSyncConfig>(key: K, value: WebdavSyncConfig[K]) => void;
    updateObjectStorageConfig: <K extends keyof ObjectStorageConfig>(key: K, value: ObjectStorageConfig[K]) => void;
    setObjectStorageConfig: (value: ObjectStorageConfig) => void;
    isAiConfigReady: (config: AiConfig, model: string) => boolean;
    openConfigDialog: (shouldPromptContinue?: boolean, tab?: ConfigTabKey) => void;
    setConfigDialogOpen: (isOpen: boolean) => void;
    clearPromptContinue: () => void;
};

const VIDEO_KEYWORDS = ["video", "sora", "veo", "kling", "wan", "hailuo", "grok-imagine", "runway", "luma", "minimax-h", "seedance", "happyhorse"];

export function boolConfig(value: string, fallback: boolean) {
    return value ? value === "true" : fallback;
}

const AUDIO_KEYWORDS = ["audio", "tts", "speech", "voice", "music", "sound"];
const IMAGE_KEYWORDS = ["seedream", "gpt-image", "nano-banana", "banana", "image", "dall-e", "dalle", "imagen", "flux", "sdxl", "stable-diffusion", "midjourney", "recraft", "ideogram", "kolors", "qwen-image"];

/** Best-effort default capability for a freshly fetched model name; user can override in the channel editor. */
export function guessCapability(name: string): ModelCapability {
    const value = name.toLowerCase();
    // MiniMax-M2 / M2.x / M3 are chat models. Do not treat the whole MiniMax family as video.
    if (/minimax-m\d/.test(value)) return "text";
    if (VIDEO_KEYWORDS.some((keyword) => value.includes(keyword))) return "video";
    if (AUDIO_KEYWORDS.some((keyword) => value.includes(keyword))) return "audio";
    if (IMAGE_KEYWORDS.some((keyword) => value.includes(keyword))) return "image";
    return "text";
}

function findChannelModel(config: AiConfig, value: string): { channel: ModelChannel; model: ChannelModel } | null {
    const decoded = decodeChannelModel(value);
    const name = decoded?.model || value;
    const channel = decoded ? config.channels.find((item) => item.id === decoded.channelId) : config.channels.find((item) => item.models.some((model) => model.name === name));
    const model = channel?.models.find((item) => item.name === name);
    return channel && model ? { channel, model } : null;
}

export function modelCapabilityOf(config: AiConfig, value: string): ModelCapability | undefined {
    return findChannelModel(config, value)?.model.capability;
}

export function modelDescriptionOf(config: AiConfig, value: string) {
    return findChannelModel(config, value)?.model.description?.trim() || "";
}

/** Best-effort unit price snippet from model description (e.g. "2.99元一条"). */
export function modelPriceHint(config: AiConfig, value: string) {
    const description = modelDescriptionOf(config, value);
    if (!description) return "";
    const match = description.match(/(?:¥|￥|\$)\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*元[^\s，,、]*/);
    return match?.[0]?.trim() || "";
}

export function modelMatchesCapability(config: AiConfig, value: string, capability?: ModelCapability) {
    if (!capability) return true;
    return modelCapabilityOf(config, value) === capability;
}

export function resolveModelForCapability(config: AiConfig, currentModel: string | undefined, capability: ModelCapability) {
    const defaultModel = capability === "image" ? config.imageModel : capability === "video" ? config.videoModel : capability === "audio" ? config.audioModel : config.textModel;
    if (currentModel && modelMatchesCapability(config, currentModel, capability)) return currentModel;
    if (defaultModel && modelMatchesCapability(config, defaultModel, capability)) return defaultModel;
    const available = selectableModelsByCapability(config, capability);
    return available[0] || "";
}

export function selectableModelsByCapability(config: AiConfig, capability?: ModelCapability) {
    if (!capability) return config.models;
    return config.channels.flatMap((channel) => channel.models.filter((model) => model.capability === capability).map((model) => encodeChannelModel(channel.id, model.name)));
}

/** The user script (if any) attached to a model; empty string means use the system default call. */
export function resolveModelScript(config: AiConfig, value: string) {
    return findChannelModel(config, value)?.model.script?.trim() || "";
}

function isAiConfigReady(config: AiConfig, model: string) {
    const channel = resolveModelChannel(config, model);
    return Boolean(model.trim() && channel.baseUrl.trim() && channel.apiKey.trim());
}

/** Normalize TTS engines / voice selection; drop unused placeholder engines. */
export function migrateAiConfig(config: AiConfig): AiConfig {
    const channels = Array.isArray(config.channels) ? config.channels : defaultConfig.channels;
    let ttsEngines = normalizeTtsEngines(config.ttsEngines);
    // Remove the auto-seeded incomplete OpenAI placeholder from earlier builds.
    ttsEngines = ttsEngines.filter((engine) => {
        if (engine.id !== "tts-openai-default" || engine.vendor !== "openai") return true;
        return Boolean(engine.apiKey.trim() || engine.baseUrl.trim());
    });
    const ttsEngineId = ttsEngines.some((engine) => engine.id === config.ttsEngineId)
        ? config.ttsEngineId
        : ttsEngines[0]?.id || "";
    const ttsVoiceId = migrateLegacyAudioVoiceId(config.audioVoice, config.ttsVoiceId);
    const audioVoice = ttsVoiceId.includes(":") ? ttsVoiceId.slice(ttsVoiceId.indexOf(":") + 1) : config.audioVoice || defaultConfig.audioVoice;
    return { ...config, channels, ttsEngines, ttsEngineId, ttsVoiceId, audioVoice };
}

export const useConfigStore = create<ConfigStore>()(
    persist(
        (set) => ({
            config: defaultConfig,
            webdav: defaultWebdavSyncConfig,
            objectStorage: defaultObjectStorageConfig,
            isConfigOpen: false,
            configTab: "channels",
            shouldPromptContinue: false,
            updateConfig: (key, value) =>
                set((state) => ({
                    config: {
                        ...state.config,
                        [key]: value,
                    },
                })),
            updateWebdavConfig: (key, value) =>
                set((state) => ({
                    webdav: {
                        ...state.webdav,
                        [key]: value,
                    },
                })),
            updateObjectStorageConfig: (key, value) =>
                set((state) => ({
                    objectStorage: {
                        ...state.objectStorage,
                        [key]: value,
                    },
                })),
            setObjectStorageConfig: (objectStorage) => set({ objectStorage }),
            isAiConfigReady: (config, model) => isAiConfigReady(config, model),
            openConfigDialog: (shouldPromptContinue = false, configTab = "channels") =>
                set({ isConfigOpen: true, shouldPromptContinue, configTab }),
            setConfigDialogOpen: (isConfigOpen) => set({ isConfigOpen }),
            clearPromptContinue: () => set({ shouldPromptContinue: false }),
        }),
        {
            name: CONFIG_STORE_KEY,
            storage: createJSONStorage(() => localForageStorage),
            partialize: (state) => ({
                config: state.config,
                webdav: state.webdav,
                objectStorage: state.objectStorage,
            }),
            merge: (persisted, current) => {
                const partial = (persisted || {}) as Partial<ConfigStore>;
                const mergedConfig = migrateAiConfig({ ...current.config, ...(partial.config || {}) });
                return {
                    ...current,
                    ...partial,
                    config: mergedConfig,
                    webdav: { ...current.webdav, ...(partial.webdav || {}) },
                    objectStorage: { ...defaultObjectStorageConfig, ...(partial.objectStorage || {}) },
                };
            },
        },
    ),
);

export function useEffectiveConfig() {
    const config = useConfigStore((state) => state.config);
    return useMemo(() => ({ ...config, channelMode: "local" as const }), [config]);
}

/** Normalize a mixed list of raw model names or model objects into deduped ChannelModel entries. */
export function normalizeChannelModels(models: Array<string | ChannelModel> | undefined): ChannelModel[] {
    const seen = new Set<string>();
    const result: ChannelModel[] = [];
    for (const item of models || []) {
        const name = (typeof item === "string" ? item : item?.name || "").trim();
        if (!name || seen.has(name)) continue;
        seen.add(name);
        const capability = typeof item === "string" ? guessCapability(name) : item.capability || guessCapability(name);
        const script = typeof item === "string" ? undefined : item.script?.trim() || undefined;
        const description = typeof item === "string" ? undefined : item.description?.trim() || undefined;
        result.push({ name, capability, script, description });
    }
    return result;
}

export function createModelChannel(channel?: Partial<ModelChannel>): ModelChannel {
    const apiFormat = normalizeApiFormat(channel?.apiFormat);
    return {
        id: channel?.id?.trim() || nanoid(),
        name: channel?.name?.trim() || i18n.t("config.channels.newName"),
        baseUrl: channel?.baseUrl?.trim() || defaultBaseUrlForApiFormat(apiFormat),
        apiKey: channel?.apiKey || "",
        apiFormat,
        models: normalizeChannelModels(channel?.models),
    };
}

export function encodeChannelModel(channelId: string, model: string) {
    return `${channelId}${CHANNEL_MODEL_SEPARATOR}${model.trim()}`;
}

export function isChannelModelValue(value: string) {
    return value.includes(CHANNEL_MODEL_SEPARATOR);
}

export function decodeChannelModel(value: string) {
    const index = value.indexOf(CHANNEL_MODEL_SEPARATOR);
    if (index < 0) return null;
    return { channelId: value.slice(0, index), model: value.slice(index + CHANNEL_MODEL_SEPARATOR.length) };
}

export function modelOptionName(value: string) {
    return decodeChannelModel(value)?.model || value;
}

export function modelOptionLabel(config: AiConfig, value: string) {
    const decoded = decodeChannelModel(value);
    if (!decoded) return value;
    const channel = config.channels.find((item) => item.id === decoded.channelId);
    return channel ? `${decoded.model}（${channel.name}）` : decoded.model;
}

export function modelOptionsFromChannels(channels: ModelChannel[]) {
    return uniqueModelOptions(channels.flatMap((channel) => channel.models.map((model) => encodeChannelModel(channel.id, model.name))));
}

export function normalizeModelOptionValue(value: string | undefined, channels: ModelChannel[]) {
    const model = (value || "").trim();
    if (!model) return "";
    const decoded = decodeChannelModel(model);
    if (decoded) {
        const channel = channels.find((item) => item.id === decoded.channelId);
        return channel && channel.models.some((item) => item.name === decoded.model) ? model : "";
    }
    const channel = channels.find((item) => item.models.some((entry) => entry.name === model)) || channels[0];
    return channel && channel.models.some((item) => item.name === model) ? encodeChannelModel(channel.id, model) : model;
}

export function resolveModelChannel(config: AiConfig, value: string) {
    const decoded = decodeChannelModel(value);
    const model = decoded?.model || value;
    const matched = decoded ? config.channels.find((channel) => channel.id === decoded.channelId) : config.channels.find((channel) => channel.models.some((item) => item.name === model));
    return matched || config.channels[0] || createModelChannel({ id: "default", name: i18n.t("config.channels.defaultName"), baseUrl: config.baseUrl, apiKey: config.apiKey, apiFormat: config.apiFormat, models: config.models.map(modelOptionName).map((name) => ({ name, capability: guessCapability(name) })) });
}

export function resolveModelRequestConfig(config: AiConfig, value: string) {
    const channel = resolveModelChannel(config, value);
    return {
        ...config,
        model: modelOptionName(value || config.model),
        baseUrl: channel.baseUrl,
        apiKey: channel.apiKey,
        apiFormat: channel.apiFormat,
    };
}

export function defaultBaseUrlForApiFormat(apiFormat: ApiCallFormat) {
    if (apiFormat === "gemini") return GEMINI_BASE_URL;
    if (apiFormat === "anthropic") return ANTHROPIC_BASE_URL;
    // Empty by default so users explicitly choose provider endpoints.
    return "";
}

export function normalizeApiFormat(apiFormat: unknown): ApiCallFormat {
    if (apiFormat === "gemini" || apiFormat === "anthropic") return apiFormat;
    return "openai";
}

function uniqueModelOptions(models: string[]) {
    return Array.from(new Set((models || []).map((model) => model.trim()).filter(Boolean)));
}

export function buildApiUrl(baseUrl: string, path: string) {
    const normalizedBaseUrl = baseUrl.trim().replace(/\/+$/, "");
    const lowerBaseUrl = normalizedBaseUrl.toLowerCase();
    const apiBaseUrl = lowerBaseUrl.endsWith("/v1") ? normalizedBaseUrl : `${normalizedBaseUrl}/v1`;
    return `${apiBaseUrl}${path}`;
}
