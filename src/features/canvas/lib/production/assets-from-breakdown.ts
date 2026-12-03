import { nanoid } from "nanoid";

import { DEFAULT_STYLE, characterPrompt, propPrompt, scenePrompt } from "./prompts";
import type { ProductionAsset, ProductionState, ScriptBreakdown } from "./types";

const KIND_RATIO = {
    character: "9:16",
    scene: "16:9",
    prop: "1:1",
} as const;

function resolveStyle(style: string | undefined) {
    return style?.trim() || DEFAULT_STYLE;
}

/** True when the card still looks auto-generated (safe to refresh prompt from breakdown). */
function canRefreshPrompt(asset: ProductionAsset) {
    if ((asset.candidates?.length || 0) > 0) return false;
    if (asset.imageUrl?.trim() || asset.adoptedImageUrl?.trim()) return false;
    return true;
}

/** Auto-built sheets always contain「设定图：」; legacy ones miss the cinematic head. */
function isLegacyAutoSheetPrompt(prompt: string) {
    const value = prompt.trim();
    if (!value.includes("设定图：")) return false;
    return !value.includes("电影级") && !value.includes("4K");
}

export type SyncAssetsOptions = {
    /** When true, rebuild prompts for assets that have no generated images yet. */
    refreshUntouched?: boolean;
};

function applyPrompt(
    current: ProductionAsset,
    prompt: string,
    refreshUntouched: boolean,
): ProductionAsset {
    if (!current.prompt.trim() || (refreshUntouched && canRefreshPrompt(current))) {
        if (current.prompt === prompt) return current;
        return { ...current, prompt };
    }
    return current;
}

/** Merge breakdown items into production assets (create missing; optionally refresh prompts). */
export function syncAssetsFromBreakdown(
    breakdown: ScriptBreakdown,
    existing: ProductionAsset[],
    style: string,
    options?: SyncAssetsOptions,
): ProductionAsset[] {
    const resolvedStyle = resolveStyle(style);
    const refreshUntouched = Boolean(options?.refreshUntouched);
    const next = existing.map((asset) => ({ ...asset }));
    const findIndex = (kind: ProductionAsset["kind"], name: string) =>
        next.findIndex((asset) => asset.kind === kind && asset.name === name);

    for (const item of breakdown.characters) {
        const name = item.name?.trim();
        if (!name) continue;
        const prompt = characterPrompt(item, resolvedStyle);
        const index = findIndex("character", name);
        if (index >= 0) {
            const current = next[index];
            let updated = applyPrompt(current, prompt, refreshUntouched);
            if (!updated.voice?.trim() && item.voice?.trim()) {
                updated = { ...updated, voice: item.voice.trim() };
            }
            next[index] = updated;
            continue;
        }
        next.push({
            id: nanoid(10),
            kind: "character",
            name,
            prompt,
            ratio: KIND_RATIO.character,
            voice: item.voice?.trim() || undefined,
            candidates: [],
        });
    }

    for (const item of breakdown.scenes) {
        const name = item.location?.trim();
        if (!name) continue;
        const prompt = scenePrompt(item, resolvedStyle);
        const index = findIndex("scene", name);
        if (index >= 0) {
            next[index] = applyPrompt(next[index], prompt, refreshUntouched);
            continue;
        }
        next.push({
            id: nanoid(10),
            kind: "scene",
            name,
            prompt,
            ratio: KIND_RATIO.scene,
            candidates: [],
        });
    }

    for (const item of breakdown.props) {
        const name = item.name?.trim();
        if (!name) continue;
        const prompt = propPrompt(item, resolvedStyle);
        const index = findIndex("prop", name);
        if (index >= 0) {
            next[index] = applyPrompt(next[index], prompt, refreshUntouched);
            continue;
        }
        next.push({
            id: nanoid(10),
            kind: "prop",
            name,
            prompt,
            ratio: KIND_RATIO.prop,
            candidates: [],
        });
    }

    return next;
}

/** Detect legacy seed from script wizard tags (e.g. "现代 · 情感") vs cinematic sheet style. */
export function isLegacyProductionStyle(style: string | undefined): boolean {
    const value = style?.trim() || "";
    if (!value) return true;
    if (value.includes("电影级") || value.includes("4K")) return false;
    // Script wizard genre tags like "现代 · 情感" / "都市 · 重生".
    if (/[·•]/.test(value) && value.length < 30) return true;
    return false;
}

/**
 * True when style and/or untouched asset prompts still look like the pre-fix
 * wizard-tag seeding (so the editor should migrate once on load).
 */
export function needsCinematicPromptMigration(state: Pick<ProductionState, "style" | "assets">): boolean {
    if (isLegacyProductionStyle(state.style)) return true;
    return state.assets.some(
        (asset) => canRefreshPrompt(asset) && isLegacyAutoSheetPrompt(asset.prompt),
    );
}
