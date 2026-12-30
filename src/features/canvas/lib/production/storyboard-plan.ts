import type { BuiltinSkill } from "@canvas/lib/agent/builtin-skills";
import { buildGenerationConfig } from "@canvas/lib/canvas/canvas-generation-helpers";
import { skillInstructionBlock } from "@canvas/lib/skill-slots/resolve";
import { agentErrorMessage, isRetryableAgentError } from "@canvas/services/api/agent-request-retry";
import { requestImageQuestion, type AiTextMessage } from "@canvas/services/api/image";
import type { AiConfig } from "@canvas/stores/use-config-store";
import { nanoid } from "nanoid";

import { parseJsonReply } from "./parse-json";
import {
    CLIP_DURATION_SECONDS,
    productionClipSeconds,
    snapshotShotReferenceIds,
    storyboardBoundOutput,
    storyboardPrompt,
    storyboardSystemPrompt,
} from "./prompts";
import { episodeMaxShots } from "./storyboard-shots";
import type { ProductionAsset, ProductionShot, ProductionState } from "./types";

type PlannedShot = {
    scene?: string;
    characters?: string[];
    props?: string[];
    prompt?: string;
    duration?: number;
    speaker?: string;
    subtitle?: string;
};

export const STORYBOARD_PLAN_MAX_ATTEMPTS = 3;
const PLAN_RETRY_BASE_MS = 800;

function isAbortError(error: unknown) {
    return Boolean(error && typeof error === "object" && (error as { name?: string }).name === "AbortError");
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

export async function planEpisodeShots(params: {
    config: AiConfig;
    model: string;
    episode: number;
    text: string;
    state: ProductionState;
    skills?: BuiltinSkill[];
    signal?: AbortSignal;
    onDelta?: (text: string) => void;
    onRetry?: (attempt: number) => void;
    retryDelayMs?: number;
}): Promise<ProductionShot[]> {
    const clipSeconds = productionClipSeconds(params.state.videoModel || params.model);
    const maxShots = episodeMaxShots(params.state, params.episode);
    const config = buildGenerationConfig(
        { ...params.config, textModel: params.model, model: params.model },
        undefined,
        "text",
    );
    const bound = skillInstructionBlock(params.skills || []);
    const system = bound || storyboardSystemPrompt(clipSeconds);
    const userBody = storyboardPrompt({
        episode: params.episode,
        text: params.text,
        assets: params.state.assets,
        maxShots,
        clipSeconds,
    });
    const messages: AiTextMessage[] = [
        { role: "system", content: system },
        {
            role: "user",
            content: bound ? `${storyboardBoundOutput(clipSeconds)}\n\n${userBody}` : userBody,
        },
    ];

    let lastError: unknown;
    for (let attempt = 1; attempt <= STORYBOARD_PLAN_MAX_ATTEMPTS; attempt += 1) {
        if (params.signal?.aborted) throw new DOMException("Aborted", "AbortError");
        try {
            const raw = await requestImageQuestion(config, messages, (delta) => params.onDelta?.(delta), {
                signal: params.signal,
            });
            const parsed = parseJsonReply<PlannedShot[]>(raw);
            if (!Array.isArray(parsed)) throw new Error("storyboard plan is not an array");
            return parsed
                .slice(0, maxShots)
                .map((item) => plannedToShot(item, params.episode, clipSeconds, params.state.assets))
                .filter((shot) => shot.prompt.trim() || shot.scene.trim());
        } catch (error) {
            lastError = error;
            if (isAbortError(error) || attempt >= STORYBOARD_PLAN_MAX_ATTEMPTS) throw error;
            const retryable = isRetryableAgentError(error) || /json|array|parse/i.test(agentErrorMessage(error));
            if (!retryable) throw error;
            params.onRetry?.(attempt + 1);
            params.onDelta?.("");
            await wait((params.retryDelayMs ?? PLAN_RETRY_BASE_MS) * 2 ** (attempt - 1), params.signal);
        }
    }
    throw lastError instanceof Error ? lastError : new Error(agentErrorMessage(lastError) || "storyboard plan failed");
}

function plannedToShot(
    item: PlannedShot,
    episode: number,
    clipSeconds: number,
    assets: ProductionAsset[],
): ProductionShot {
    const shot: ProductionShot = {
        id: nanoid(10),
        episode,
        scene: String(item.scene || "").trim(),
        characters: Array.isArray(item.characters)
            ? item.characters.map((name) => String(name).trim()).filter(Boolean)
            : [],
        props: Array.isArray(item.props) ? item.props.map((name) => String(name).trim()).filter(Boolean) : [],
        prompt: String(item.prompt || "").trim(),
        speaker: typeof item.speaker === "string" ? item.speaker.trim() : undefined,
        subtitle: typeof item.subtitle === "string" ? item.subtitle.trim() : "",
        duration: Number(item.duration) > 0 ? Number(item.duration) : clipSeconds || CLIP_DURATION_SECONDS,
        takes: [],
        trimIn: 0,
        include: true,
    };
    shot.referenceAssetIds = snapshotShotReferenceIds(shot, assets);
    return shot;
}

export function replaceEpisodeShots(shots: ProductionShot[], episode: number, next: ProductionShot[]) {
    return [...shots.filter((shot) => shot.episode !== episode), ...next].sort(
        (a, b) => a.episode - b.episode || a.id.localeCompare(b.id),
    );
}
