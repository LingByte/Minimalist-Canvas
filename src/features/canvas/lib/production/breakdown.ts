import type { BuiltinSkill } from "@canvas/lib/agent/builtin-skills";
import { OVERSEAS_ASSETS_SKILL } from "@canvas/lib/agent/skill-display";
import { buildGenerationConfig } from "@canvas/lib/canvas/canvas-generation-helpers";
import { joinEpisodes, splitEpisodes } from "@canvas/lib/scripts/episode-parse";
import { skillInstructionBlock } from "@canvas/lib/skill-slots/resolve";
import { requestImageQuestion, type AiTextMessage } from "@canvas/services/api/image";
import {
    agentErrorMessage,
    isRetryableAgentError,
} from "@canvas/services/api/agent-request-retry";
import type { AiConfig } from "@canvas/stores/use-config-store";

import { clampCharacterOutfits } from "./asset-variants";
import { OVERSEAS_EPISODES_PER_PASS, overseasBreakdownPrompt } from "./overseas-breakdown";
import { parseJsonReply } from "./parse-json";
import { SCREENWRITER_SYSTEM, breakdownPrompt } from "./prompts";
import type {
    BreakdownCharacter,
    BreakdownProp,
    BreakdownScene,
    ScriptBreakdown,
} from "./types";

const EPISODES_PER_PASS = 5;
export const BREAKDOWN_MAX_ATTEMPTS = 3;
const BREAKDOWN_RETRY_BASE_MS = 800;
const JSON_REPAIR =
    "只输出一个合法 JSON 对象，不要 markdown，不要解释。字段：characters、scenes、props。";

function breakdownKey(value: string) {
    return value
        .replaceAll(/[（(][^）)]*[）)]/g, "")
        .replaceAll(/\s+/g, "")
        .toLowerCase();
}

export function trimBreakdownAssets(result: ScriptBreakdown): ScriptBreakdown {
    return {
        characters: result.characters ?? [],
        scenes: result.scenes ?? [],
        props: result.props ?? [],
    };
}

function mergeEpisodes(a: number[], b: unknown) {
    const extra = Array.isArray(b) ? b.map(Number).filter(Number.isFinite) : [];
    return [...new Set([...a, ...extra])].sort((x, y) => x - y);
}

function mergeInto<T extends { episodes: number[] }>(list: T[], incoming: unknown, keyOf: (item: T) => string) {
    if (!Array.isArray(incoming)) return;
    for (const raw of incoming as T[]) {
        if (!raw || typeof raw !== "object") continue;
        const key = keyOf(raw);
        if (!key) continue;
        const existing = list.find((item) => keyOf(item) === key);
        if (existing) {
            existing.episodes = mergeEpisodes(existing.episodes, raw.episodes);
            const incomingFields = raw as Record<string, unknown>;
            const existingFields = existing as Record<string, unknown>;
            for (const [field, value] of Object.entries(incomingFields)) {
                if (field === "episodes") continue;
                if (field === "outfits") {
                    const incomingOutfits = clampCharacterOutfits(value as BreakdownCharacter["outfits"]);
                    const currentOutfits = clampCharacterOutfits(existingFields.outfits as BreakdownCharacter["outfits"]);
                    if (incomingOutfits.length >= 2 && currentOutfits.length < 2) {
                        existingFields.outfits = incomingOutfits;
                    }
                    continue;
                }
                if (typeof value !== "string" || !value.trim()) continue;
                const current = existingFields[field];
                if (typeof current === "string" && current.trim()) continue;
                if (current !== undefined && current !== "") continue;
                existingFields[field] = value.trim();
            }
            continue;
        }
        list.push({ ...raw, episodes: mergeEpisodes([], raw.episodes) });
    }
}

/** Overseas batches may echo known items as name-only stubs; a stub for an unknown item has nothing to show. */
function dropUnknownStubs(parsed: Partial<ScriptBreakdown>, known: ScriptBreakdown) {
    const sceneKey = (item: BreakdownScene) => `${breakdownKey(String(item.location ?? ""))}|${breakdownKey(String(item.time ?? ""))}`;
    const nameKey = (item: { name: string }) => breakdownKey(String(item.name ?? ""));
    const keep = <T extends { imagePrompt?: string; appearance?: string; description?: string }>(
        incoming: T[] | undefined,
        existing: T[],
        keyOf: (item: T) => string,
    ) => {
        if (!Array.isArray(incoming)) return incoming;
        const keys = new Set(existing.map(keyOf));
        return incoming.filter((item) => item && (item.imagePrompt || item.appearance || item.description || keys.has(keyOf(item))));
    };
    parsed.characters = keep(parsed.characters, known.characters, nameKey);
    parsed.scenes = keep(parsed.scenes, known.scenes, sceneKey);
    parsed.props = keep(parsed.props, known.props, nameKey);
}

async function askText(input: {
    config: AiConfig;
    model: string;
    system: string;
    user: string;
    signal?: AbortSignal;
    onDelta?: (text: string) => void;
}) {
    const config = buildGenerationConfig({ ...input.config, textModel: input.model, model: input.model }, undefined, "text");
    const messages: AiTextMessage[] = [
        { role: "system", content: input.system },
        { role: "user", content: input.user },
    ];
    return requestImageQuestion(config, messages, (delta) => input.onDelta?.(delta), { signal: input.signal });
}

function wait(ms: number, signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
            reject(new DOMException("Aborted", "AbortError"));
            return;
        }
        const timer = setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            clearTimeout(timer);
            reject(new DOMException("Aborted", "AbortError"));
        };
        signal?.addEventListener("abort", onAbort, { once: true });
    });
}

function isAbortError(error: unknown) {
    return Boolean(error && typeof error === "object" && (error as { name?: string }).name === "AbortError");
}

async function askBreakdownBatch(input: {
    config: AiConfig;
    model: string;
    system: string;
    user: string;
    signal?: AbortSignal;
    onDelta?: (text: string) => void;
}): Promise<Partial<ScriptBreakdown>> {
    const ask = (user: string) =>
        askText({
            config: input.config,
            model: input.model,
            system: input.system,
            user,
            signal: input.signal,
            onDelta: input.onDelta,
        });
    const raw = await ask(input.user);
    try {
        return parseJsonReply<Partial<ScriptBreakdown>>(raw);
    } catch {
        const repaired = await ask(`${input.user}\n\n${JSON_REPAIR}`);
        return parseJsonReply<Partial<ScriptBreakdown>>(repaired);
    }
}

async function retryBreakdownBatch<T>(
    call: () => Promise<T>,
    options: {
        signal?: AbortSignal;
        retryDelayMs?: number;
        onRetry?: (attempt: number, error: unknown) => void;
    } = {},
): Promise<T> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= BREAKDOWN_MAX_ATTEMPTS; attempt += 1) {
        if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
        try {
            return await call();
        } catch (error) {
            lastError = error;
            if (isAbortError(error) || !isRetryableAgentError(error) || attempt >= BREAKDOWN_MAX_ATTEMPTS) {
                throw error;
            }
            options.onRetry?.(attempt + 1, error);
            await wait((options.retryDelayMs ?? BREAKDOWN_RETRY_BASE_MS) * 2 ** (attempt - 1), options.signal);
        }
    }
    throw lastError instanceof Error ? lastError : new Error(agentErrorMessage(lastError) || "breakdown failed");
}

/** Run asset breakdown over a full script (batched by episode). */
export async function runScriptBreakdown(params: {
    content: string;
    config: AiConfig;
    model: string;
    skills?: BuiltinSkill[];
    signal?: AbortSignal;
    onProgress?: (label: string) => void;
    onStream?: (text: string) => void;
    onPartial?: (result: ScriptBreakdown) => void;
    onRetry?: (info: { from: number; to: number; attempt: number; error: string }) => void;
    retryDelayMs?: number;
}): Promise<ScriptBreakdown> {
    const episodes = splitEpisodes(params.content.trim());
    const result: ScriptBreakdown = { characters: [], scenes: [], props: [] };
    if (!episodes.length) {
        throw new Error("script is empty");
    }
    const overseas = Boolean(params.skills?.some((skill) => skill.name === OVERSEAS_ASSETS_SKILL));
    const perPass = overseas ? OVERSEAS_EPISODES_PER_PASS : EPISODES_PER_PASS;
    const buildPrompt = overseas ? overseasBreakdownPrompt : breakdownPrompt;
    // The overseas skill's output rules sit at the end, so never clip it.
    const skillBlock = skillInstructionBlock(params.skills || [], overseas ? Infinity : undefined);
    const system = skillBlock ? `${SCREENWRITER_SYSTEM}\n\n${skillBlock}` : SCREENWRITER_SYSTEM;
    for (let start = 0; start < episodes.length; start += perPass) {
        const batch = episodes.slice(start, start + perPass);
        const from = batch[0]?.number ?? 0;
        const to = batch.at(-1)?.number ?? from;
        params.onProgress?.(`breakdown:${from}-${to}`);
        params.onStream?.("");
        const parsed = await retryBreakdownBatch(
            () =>
                askBreakdownBatch({
                    config: params.config,
                    model: params.model,
                    system,
                    user: buildPrompt({
                        script: joinEpisodes(batch),
                        known: result,
                    }),
                    signal: params.signal,
                    onDelta: (text) => params.onStream?.(text),
                }),
            {
                signal: params.signal,
                retryDelayMs: params.retryDelayMs,
                onRetry: (attempt, error) => {
                    params.onProgress?.(`breakdown-retry:${from}-${to}:${attempt}`);
                    params.onRetry?.({ from, to, attempt, error: agentErrorMessage(error) });
                    params.onStream?.("");
                },
            },
        );
        if (overseas) dropUnknownStubs(parsed, result);
        mergeInto<BreakdownCharacter>(result.characters, parsed.characters, (item) => breakdownKey(String(item.name ?? "")));
        mergeInto<BreakdownScene>(result.scenes, parsed.scenes, (item) =>
            item.location ? `${breakdownKey(String(item.location))}|${breakdownKey(String(item.time ?? ""))}` : "",
        );
        mergeInto<BreakdownProp>(result.props, parsed.props, (item) => breakdownKey(String(item.name ?? "")));
        const trimmed = trimBreakdownAssets(result);
        result.characters = trimmed.characters;
        result.scenes = trimmed.scenes;
        result.props = trimmed.props;
        params.onPartial?.({ ...trimmed });
    }
    return trimBreakdownAssets(result);
}

export { mergeInto as mergeBreakdownInto };
