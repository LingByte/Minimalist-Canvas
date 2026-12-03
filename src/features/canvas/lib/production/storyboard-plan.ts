import type { BuiltinSkill } from "@canvas/lib/agent/builtin-skills";
import { buildGenerationConfig } from "@canvas/lib/canvas/canvas-generation-helpers";
import { skillInstructionBlock } from "@canvas/lib/skill-slots/resolve";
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

export async function planEpisodeShots(params: {
    config: AiConfig;
    model: string;
    episode: number;
    text: string;
    state: ProductionState;
    skills?: BuiltinSkill[];
    signal?: AbortSignal;
    onDelta?: (text: string) => void;
}): Promise<ProductionShot[]> {
    const clipSeconds = productionClipSeconds(params.state.videoModel || params.model);
    const maxShots = Math.max(1, Math.min(40, params.state.maxShots || 8));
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
    const raw = await requestImageQuestion(config, messages, (delta) => params.onDelta?.(delta), {
        signal: params.signal,
    });
    const parsed = parseJsonReply<PlannedShot[]>(raw);
    if (!Array.isArray(parsed)) throw new Error("storyboard plan is not an array");
    return parsed
        .slice(0, maxShots)
        .map((item) => plannedToShot(item, params.episode, clipSeconds, params.state.assets))
        .filter((shot) => shot.prompt.trim() || shot.scene.trim());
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
