import { kvStore } from "@canvas/services/fs-store";
import { toIntlLocale } from "@/i18n/languages";

import { runPromptSource, type RawPrompt } from "./prompt-source-runtime";
import { usePromptSourceStore } from "@canvas/stores/use-prompt-source-store";
import type { PromptSource } from "./prompt-source-presets";

export type Prompt = RawPrompt & {
    sourceId: string;
    category: string;
    githubUrl: string;
};

export const ALL_PROMPTS_OPTION = "all";

export type PromptListResponse = {
    items: Prompt[];
    tags: string[];
    categories: string[];
    total: number;
};

export type PromptSourceStatus = {
    sourceId: string;
    count: number;
    lastSuccessAt: string;
    lastError: string;
};

export type PromptSourceRefreshResult = PromptSourceStatus & {
    sourceName: string;
    success: boolean;
};

export type PromptSourceRefreshSummary = {
    results: PromptSourceRefreshResult[];
    total: number;
    successCount: number;
    failureCount: number;
};

type SourceCache = PromptSourceStatus & {
    items: Prompt[];
    fetchedAt: number;
    signature: string;
};

const refreshFailure = "提示词来源更新失败，请检查来源地址后重试。";
const promptCacheStore = kvStore("prompt_cache");
/** In-process cache so list/filter/pagination does not re-hit Tauri FS every time. */
const memoryCache = new Map<string, SourceCache>();
const loadingSources = new Map<string, Promise<PromptSourceRefreshResult | null>>();
let allPromptsCache: { signature: string; items: Prompt[] } | null = null;

function enabledSources() {
    return usePromptSourceStore.getState().sources.filter((source) => source.enabled);
}

function cacheKey(sourceId: string) {
    return `prompt-source:${sourceId}`;
}

function sourceSignature(source: PromptSource) {
    return JSON.stringify([source.name, source.url, source.homepage]);
}

function enabledSourcesSignature() {
    return enabledSources()
        .map((source) => `${source.id}:${sourceSignature(source)}`)
        .join("|");
}

function invalidateAllPromptsCache() {
    allPromptsCache = null;
}

function withSourceMeta(source: PromptSource, items: RawPrompt[]): Prompt[] {
    return items.map((item) => ({
        ...item,
        description: item.description || "",
        referenceImageUrls: Array.isArray(item.referenceImageUrls) ? item.referenceImageUrls : [],
        sourceId: source.id,
        category: source.name,
        githubUrl: item.sourceUrl || source.homepage,
    }));
}

async function readSourceCache(source: PromptSource) {
    const expected = sourceSignature(source);
    const mem = memoryCache.get(source.id);
    if (mem?.signature === expected) return mem;

    const cache = await promptCacheStore.getItem<SourceCache>(cacheKey(source.id));
    if (cache?.signature !== expected) return null;
    memoryCache.set(source.id, cache);
    return cache;
}

async function writeSourceCache(source: PromptSource, cache: SourceCache) {
    memoryCache.set(source.id, cache);
    invalidateAllPromptsCache();
    await promptCacheStore.setItem(cacheKey(source.id), cache);
}

async function refreshSourceRecord(source: PromptSource): Promise<PromptSourceRefreshResult | null> {
    if (!usePromptSourceStore.getState().sources.includes(source)) return null;
    const request = new AbortController();
    const unsubscribe = usePromptSourceStore.subscribe(({ sources }) => {
        if (!sources.includes(source)) request.abort();
    });
    try {
        const previous = await readSourceCache(source);
        if (request.signal.aborted) return null;
        let items: Prompt[];
        let fetchedAt: number;
        let lastSuccessAt: string;
        let lastError = "";
        try {
            items = withSourceMeta(source, await runPromptSource(source, { signal: request.signal }));
            fetchedAt = Date.now();
            lastSuccessAt = new Date(fetchedAt).toISOString();
        } catch (error) {
            if (request.signal.aborted) return null;
            console.error("[prompts] refresh source", error);
            items = previous?.items ?? [];
            fetchedAt = previous?.fetchedAt ?? 0;
            lastSuccessAt = previous?.lastSuccessAt ?? "";
            lastError = refreshFailure;
        }
        if (request.signal.aborted) return null;
        const cache: SourceCache = {
            sourceId: source.id,
            items,
            count: items.length,
            lastSuccessAt,
            fetchedAt,
            lastError,
            signature: sourceSignature(source),
        };
        await writeSourceCache(source, cache);
        return request.signal.aborted
            ? null
            : {
                  sourceId: source.id,
                  sourceName: source.name,
                  count: items.length,
                  lastSuccessAt,
                  lastError,
                  success: !lastError,
              };
    } finally {
        unsubscribe();
    }
}

function getOrStartRefresh(source: PromptSource) {
    const current = loadingSources.get(source.id);
    if (current) return current;
    // Parallel per-source refresh (no global serial queue) — cold start was waiting on ~13 sources in a chain.
    const loading = refreshSourceRecord(source).finally(() => loadingSources.delete(source.id));
    loadingSources.set(source.id, loading);
    return loading;
}

/**
 * Local-first: serve durable kv / memory cache when present.
 * Network fetch only when cache is missing (first open) or via explicit refresh*.
 */
async function getSourcePrompts(source: PromptSource): Promise<Prompt[]> {
    if (!usePromptSourceStore.getState().sources.includes(source)) return [];
    const cached = await readSourceCache(source);
    if (cached) return cached.items;

    const result = await getOrStartRefresh(source);
    if (!result) return [];
    if (!result.success && !result.count) throw new Error(result.lastError);
    const latest = await readSourceCache(source);
    return usePromptSourceStore.getState().sources.includes(source) ? (latest?.items ?? []) : [];
}

async function getAllPrompts(): Promise<Prompt[]> {
    const signature = enabledSourcesSignature();
    if (allPromptsCache?.signature === signature) return allPromptsCache.items;

    const settled = await Promise.all(
        enabledSources().map(async (source) => {
            try {
                return await getSourcePrompts(source);
            } catch {
                return [];
            }
        }),
    );
    const items = settled.flat();
    allPromptsCache = { signature, items };
    return items;
}

/** Prefetch local prompt caches into memory after source store hydrate (non-blocking). */
export async function warmPromptCaches() {
    await getAllPrompts();
}

export async function fetchPrompts({
    keyword = "",
    tag = [],
    category = ALL_PROMPTS_OPTION,
    page = 1,
    pageSize = 20,
}: {
    keyword?: string;
    tag?: string[];
    category?: string;
    page?: number;
    pageSize?: number;
} = {}): Promise<PromptListResponse> {
    const items = await getAllPrompts();
    const normalizedKeyword = keyword.trim().toLowerCase();
    const normalizedPage = Math.max(1, page);
    const normalizedPageSize = Math.max(1, Math.min(100, pageSize));
    const withoutTagFilter = filterPrompts(items, { keyword: normalizedKeyword, category, tags: [] });
    const filtered = filterPrompts(items, { keyword: normalizedKeyword, category, tags: tag });
    const categories = enabledSources().map((source) => source.name);

    return {
        items: filtered.slice((normalizedPage - 1) * normalizedPageSize, normalizedPage * normalizedPageSize),
        tags: collectTags(withoutTagFilter),
        categories,
        total: filtered.length,
    };
}

export async function fetchSourcePrompts(sourceId: string): Promise<Prompt[]> {
    const source = usePromptSourceStore.getState().sources.find((item) => item.id === sourceId);
    if (!source) throw new Error("提示词来源不存在");
    return getSourcePrompts(source);
}

/** Loads the full local/cache list for a source (content preview). */
export async function fetchAllSourcePrompts(sourceId: string): Promise<Prompt[]> {
    return fetchSourcePrompts(sourceId);
}

export async function refreshSource(sourceId: string): Promise<PromptSourceRefreshResult> {
    const source = usePromptSourceStore.getState().sources.find((item) => item.id === sourceId);
    if (!source) throw new Error("提示词来源不存在");
    // Drop memory so the next read sees the refreshed record.
    memoryCache.delete(source.id);
    invalidateAllPromptsCache();
    const result = await getOrStartRefresh(source);
    if (!result) throw new Error("提示词来源已更改，请重新拉取。");
    if (!result.success) throw new Error(result.lastError);
    return result;
}

export async function refreshAllSources(): Promise<PromptSourceRefreshSummary> {
    memoryCache.clear();
    invalidateAllPromptsCache();
    const results = await Promise.all(enabledSources().map(getOrStartRefresh));
    return summarizeRefresh(results);
}

export async function fetchPromptSourceStatuses(): Promise<Record<string, PromptSourceStatus>> {
    const entries = await Promise.all(
        usePromptSourceStore.getState().sources.map(async (source) => {
            const cache = await readSourceCache(source);
            return [
                source.id,
                {
                    sourceId: source.id,
                    count: cache?.items?.length || 0,
                    lastSuccessAt: cache?.lastSuccessAt || "",
                    lastError: cache?.lastError ? refreshFailure : "",
                },
            ] as const;
        }),
    );
    return Object.fromEntries(entries);
}

function summarizeRefresh(completed: (PromptSourceRefreshResult | null)[]): PromptSourceRefreshSummary {
    const results = completed.filter((result): result is PromptSourceRefreshResult => result !== null);
    return {
        results,
        total: results.reduce((total, item) => total + item.count, 0),
        successCount: results.filter((item) => item.success).length,
        failureCount: results.filter((item) => !item.success).length,
    };
}

function filterPrompts(items: Prompt[], options: { keyword: string; category: string; tags: string[] }) {
    return items.filter((item) => {
        if (isActiveOption(options.category) && item.category !== options.category) return false;
        if (options.tags.length && !options.tags.some((tag) => item.tags.includes(tag))) return false;
        if (!options.keyword) return true;
        return [item.title, item.prompt, item.description, item.category, ...item.tags]
            .join(" ")
            .toLowerCase()
            .includes(options.keyword);
    });
}

function collectTags(items: Prompt[]) {
    return Array.from(new Set(items.flatMap((item) => item.tags).filter(Boolean)));
}

function isActiveOption(value: string) {
    return value && value !== ALL_PROMPTS_OPTION && value !== "all";
}

export function formatPromptDate(value: string, locale?: string) {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
        ? ""
        : new Intl.DateTimeFormat(toIntlLocale(locale), { year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}
