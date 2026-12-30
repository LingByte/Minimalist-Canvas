import { kvStore } from "@canvas/services/fs-store";
import { toIntlLocale } from "@/i18n/languages";

import { runPromptSource, type RawPrompt } from "./prompt-source-runtime";
import { usePromptSourceStore, waitPromptSourceStoreHydrated } from "@canvas/stores/use-prompt-source-store";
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
const readingSources = new Map<string, Promise<SourceCache | null>>();
let allPromptsCache: { signature: string; items: Prompt[] } | null = null;
let allPromptsInflight: Promise<Prompt[]> | null = null;
let allPromptsInflightSig = "";
let allPromptsEpoch = 0;
let cacheWriteEpoch = 0;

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
    allPromptsEpoch += 1;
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

async function ensurePromptLibraryReady() {
    await waitPromptSourceStoreHydrated();
    const store = usePromptSourceStore.getState();
    if (!store.loaded) await store.loadSources();
}

async function readSourceCache(source: PromptSource) {
    const expected = sourceSignature(source);
    const mem = memoryCache.get(source.id);
    if (mem?.signature === expected) return mem;

    const pending = readingSources.get(source.id);
    if (pending) {
        const inflight = await pending;
        return inflight?.signature === expected ? inflight : null;
    }

    const writeEpoch = cacheWriteEpoch;
    const loading = (async () => {
        const cache = await promptCacheStore.getItem<SourceCache>(cacheKey(source.id));
        if (cache?.signature !== expected) return null;
        if (writeEpoch === cacheWriteEpoch) memoryCache.set(source.id, cache);
        return memoryCache.get(source.id)?.signature === expected ? memoryCache.get(source.id)! : cache;
    })().finally(() => readingSources.delete(source.id));
    readingSources.set(source.id, loading);
    return loading;
}

async function writeSourceCache(source: PromptSource, cache: SourceCache) {
    cacheWriteEpoch += 1;
    memoryCache.set(source.id, cache);
    invalidateAllPromptsCache();
    await promptCacheStore.setItem(cacheKey(source.id), cache);
}

function liveSource(sourceId: string) {
    return usePromptSourceStore.getState().sources.find((item) => item.id === sourceId) || null;
}

async function refreshSourceRecord(source: PromptSource): Promise<PromptSourceRefreshResult | null> {
    if (!liveSource(source.id)) return null;
    const request = new AbortController();
    const unsubscribe = usePromptSourceStore.subscribe(({ sources }) => {
        if (!sources.some((item) => item.id === source.id)) request.abort();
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
 * List/page loads never hit the network.
 * Serve durable kv / memory cache when present; remote JSON is pulled only by refresh*.
 */
async function getSourcePrompts(source: PromptSource): Promise<Prompt[]> {
    const current = usePromptSourceStore.getState().sources.find((item) => item.id === source.id);
    if (!current?.enabled) return [];
    const cached = await readSourceCache(current);
    return cached?.items ?? [];
}

async function loadAllPrompts(signature: string, epoch: number): Promise<Prompt[]> {
    const settled = await Promise.all(enabledSources().map((source) => getSourcePrompts(source)));
    const items = settled.flat();
    if (epoch === allPromptsEpoch) allPromptsCache = { signature, items };
    return items;
}

async function getAllPrompts(): Promise<Prompt[]> {
    await ensurePromptLibraryReady();
    const signature = enabledSourcesSignature();
    if (allPromptsCache?.signature === signature) return allPromptsCache.items;
    if (allPromptsInflight && allPromptsInflightSig === signature) return allPromptsInflight;

    const epoch = allPromptsEpoch;
    allPromptsInflightSig = signature;
    allPromptsInflight = loadAllPrompts(signature, epoch).finally(() => {
        if (allPromptsInflightSig === signature) allPromptsInflight = null;
    });
    return allPromptsInflight;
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
    await ensurePromptLibraryReady();
    const source = usePromptSourceStore.getState().sources.find((item) => item.id === sourceId);
    if (!source) throw new Error("提示词来源不存在");
    return getSourcePrompts(source);
}

/** Loads the full local/cache list for a source (content preview). */
export async function fetchAllSourcePrompts(sourceId: string): Promise<Prompt[]> {
    return fetchSourcePrompts(sourceId);
}

export async function refreshSource(sourceId: string): Promise<PromptSourceRefreshResult> {
    await ensurePromptLibraryReady();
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
    await ensurePromptLibraryReady();
    cacheWriteEpoch += 1;
    memoryCache.clear();
    invalidateAllPromptsCache();
    const results = await Promise.all(enabledSources().map(getOrStartRefresh));
    invalidateAllPromptsCache();
    return summarizeRefresh(results);
}

export async function fetchPromptLibraryMeta(): Promise<{ lastSyncedAt: string; cachedCount: number }> {
    const statuses = await fetchPromptSourceStatuses();
    const enabled = new Set(enabledSources().map((source) => source.id));
    let lastSyncedAt = "";
    let cachedCount = 0;
    for (const status of Object.values(statuses)) {
        if (!enabled.has(status.sourceId)) continue;
        cachedCount += status.count;
        if (status.lastSuccessAt && status.lastSuccessAt > lastSyncedAt) lastSyncedAt = status.lastSuccessAt;
    }
    return { lastSyncedAt, cachedCount };
}

export async function fetchPromptSourceStatuses(): Promise<Record<string, PromptSourceStatus>> {
    await ensurePromptLibraryReady();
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
    const counts = new Map<string, number>();
    for (const item of items) {
        for (const tag of item.tags) {
            if (!tag) continue;
            counts.set(tag, (counts.get(tag) || 0) + 1);
        }
    }
    return Array.from(counts.entries())
        .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
        .map(([tag]) => tag);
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

export function formatPromptSyncedAt(value: string, locale?: string) {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
        ? ""
        : date.toLocaleString(toIntlLocale(locale), { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}
