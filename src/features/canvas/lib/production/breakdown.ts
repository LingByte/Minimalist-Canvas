import type { BuiltinSkill } from "@canvas/lib/agent/builtin-skills";
import { buildGenerationConfig } from "@canvas/lib/canvas/canvas-generation-helpers";
import { joinEpisodes, splitEpisodes } from "@canvas/lib/scripts/episode-parse";
import { skillInstructionBlock } from "@canvas/lib/skill-slots/resolve";
import { requestImageQuestion, type AiTextMessage } from "@canvas/services/api/image";
import type { AiConfig } from "@canvas/stores/use-config-store";

import { parseJsonReply } from "./parse-json";
import { SCREENWRITER_SYSTEM, breakdownPrompt } from "./prompts";
import type {
    BreakdownCharacter,
    BreakdownProp,
    BreakdownScene,
    ScriptBreakdown,
} from "./types";

const EPISODES_PER_PASS = 5;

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
}): Promise<ScriptBreakdown> {
    const episodes = splitEpisodes(params.content.trim());
    const result: ScriptBreakdown = { characters: [], scenes: [], props: [] };
    if (!episodes.length) {
        throw new Error("script is empty");
    }
    const skillBlock = skillInstructionBlock(params.skills || []);
    const system = skillBlock ? `${SCREENWRITER_SYSTEM}\n\n${skillBlock}` : SCREENWRITER_SYSTEM;
    for (let start = 0; start < episodes.length; start += EPISODES_PER_PASS) {
        const batch = episodes.slice(start, start + EPISODES_PER_PASS);
        params.onProgress?.(`breakdown:${batch[0]?.number}-${batch.at(-1)?.number}`);
        params.onStream?.("");
        const raw = await askText({
            config: params.config,
            model: params.model,
            system,
            user: breakdownPrompt({
                script: joinEpisodes(batch),
                known: result,
            }),
            signal: params.signal,
            onDelta: (text) => params.onStream?.(text),
        });
        const parsed = parseJsonReply<Partial<ScriptBreakdown>>(raw);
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
