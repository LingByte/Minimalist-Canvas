/** Optional external genre / market research API (skipped when no keys). */

import type { HarnessEnvironment } from "./contracts";

export const RESEARCH_API_CONFIG_PATH = ".minimalist/harness/research-api.json";

export type ResearchApiConfig = {
    enabled?: boolean;
    baseUrl?: string;
    apiKey?: string;
    /** Path appended to baseUrl, default /v1/genre-intel */
    path?: string;
};

export async function readResearchApiConfig(files: HarnessEnvironment["files"]): Promise<ResearchApiConfig | null> {
    if (!(await files.exists(RESEARCH_API_CONFIG_PATH))) return null;
    try {
        return JSON.parse(await files.readText(RESEARCH_API_CONFIG_PATH)) as ResearchApiConfig;
    } catch {
        return null;
    }
}

export type ExternalResearchHit = {
    title: string;
    summary?: string;
    tags?: string[];
    url?: string;
};

/** Returns null when disabled / missing keys / network failure — callers must fall back to crew-only research. */
export async function fetchExternalGenreIntel(
    files: HarnessEnvironment["files"],
    query: string,
): Promise<{ hits: ExternalResearchHit[]; source: string } | null> {
    const cfg = await readResearchApiConfig(files);
    if (!cfg?.enabled || !cfg.baseUrl?.startsWith("http") || !cfg.apiKey?.trim()) return null;
    const path = cfg.path || "/v1/genre-intel";
    const url = `${cfg.baseUrl.replace(/\/$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
    try {
        const res = await fetch(url, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${cfg.apiKey.trim()}`,
            },
            body: JSON.stringify({ query }),
            signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) return null;
        const data = (await res.json()) as { hits?: ExternalResearchHit[]; results?: ExternalResearchHit[] };
        const hits = data.hits || data.results || [];
        if (!Array.isArray(hits) || !hits.length) return null;
        return { hits, source: url };
    } catch {
        return null;
    }
}
