import {
    buildCharacterAsset,
    buildPropAsset,
    buildSceneAssetFromGroup,
    ensureAssetVariants,
    groupScenesByLocation,
    resolvedVariantImageUrl,
    upgradeAssetWithIncoming,
} from "./asset-variants";
import { assetRatioPhrase, DEFAULT_ASSET_RATIO, DEFAULT_STYLE } from "./prompts";
import type { ProductionAsset, ProductionState, ScriptBreakdown } from "./types";

function resolveStyle(style: string | undefined) {
    return style?.trim() || DEFAULT_STYLE;
}

function assetHasImage(asset: ProductionAsset) {
    if ((asset.candidates?.length || 0) > 0) return true;
    if (asset.imageUrl?.trim() || asset.adoptedImageUrl?.trim()) return true;
    return (asset.variants ?? []).some((variant) => Boolean(resolvedVariantImageUrl(variant)));
}

/** True when the card still looks auto-generated (safe to refresh prompt from breakdown). */
function canRefreshPrompt(asset: ProductionAsset) {
    return !assetHasImage(asset);
}

/** Auto-built sheets always contain「设定图：」; legacy ones miss the cinematic head. */
function isLegacyAutoSheetPrompt(prompt: string) {
    const value = prompt.trim();
    if (!value.includes("设定图：")) return false;
    return !value.includes("电影级") && !value.includes("4K");
}

function looksOverseasImagePrompt(prompt: string) {
    return /full-body|character reference|establishing shot|photorealistic|empty set|Avoid:/i.test(prompt);
}

/** Auto sheet copy that should be rebuilt onto the 16:9 Chinese template. */
export function isAutoSheetPrompt(prompt: string) {
    const value = prompt.trim();
    if (!value) return true;
    if (looksOverseasImagePrompt(value)) return true;
    if (value.includes("设定图：") || value.includes("设定图:")) return true;
    if (value.includes("全身正面定妆") || /竖屏\s*9\s*[:：]\s*16/.test(value)) return true;
    return false;
}

export function needsSheetFormatMigration(assets: ProductionAsset[]): boolean {
    return assets.some((asset) => {
        if (!(asset.ratio || "").trim()) return true;
        const ratio = asset.ratio || DEFAULT_ASSET_RATIO;
        const phrase = assetRatioPhrase(ratio);
        const prompts = [asset.prompt, ...(asset.variants ?? []).map((item) => item.prompt)];
        return prompts.some((prompt) => {
            if (!isAutoSheetPrompt(prompt)) return false;
            if (looksOverseasImagePrompt(prompt)) return true;
            if (!prompt.includes(phrase) && !prompt.includes(ratio)) return true;
            if (asset.kind === "character" && !prompt.includes("四视图定妆")) return true;
            return false;
        });
    });
}

export type SyncAssetsOptions = {
    /** When true, rebuild prompts for assets that have no generated images yet. */
    refreshUntouched?: boolean;
    /** When true, rebuild auto sheet prompts even if a plate already has an image. */
    refreshAutoSheets?: boolean;
};

function applyIncomingPrompt(
    current: ProductionAsset,
    incoming: ProductionAsset,
    refreshUntouched: boolean,
    refreshAutoSheets: boolean,
): ProductionAsset {
    let next = upgradeAssetWithIncoming(current, incoming);
    const rebuild =
        (refreshAutoSheets && isAutoSheetPrompt(next.prompt)) || (refreshUntouched && canRefreshPrompt(next));
    if (rebuild) {
        const live = ensureAssetVariants(incoming);
        next = ensureAssetVariants({
            ...next,
            ratio: live.ratio,
            prompt: live.prompt,
            variants: (ensureAssetVariants(next).variants ?? []).map((variant) => {
                const plate = live.variants?.find((item) => item.slot === variant.slot);
                return plate ? { ...variant, prompt: plate.prompt || variant.prompt } : variant;
            }),
        });
    } else if (!next.prompt.trim()) {
        next = { ...next, prompt: incoming.prompt };
    }
    return next;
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
    const refreshAutoSheets = Boolean(options?.refreshAutoSheets);
    const next = existing.map((asset) => ensureAssetVariants({ ...asset }));
    const findIndex = (kind: ProductionAsset["kind"], name: string) =>
        next.findIndex((asset) => asset.kind === kind && asset.name === name);

    for (const item of breakdown.characters) {
        const name = item.name?.trim();
        if (!name) continue;
        const incoming = buildCharacterAsset(item, resolvedStyle);
        const index = findIndex("character", name);
        if (index >= 0) {
            let updated = applyIncomingPrompt(next[index]!, incoming, refreshUntouched, refreshAutoSheets);
            if (!updated.voice?.trim() && item.voice?.trim()) {
                updated = { ...updated, voice: item.voice.trim() };
            }
            next[index] = updated;
            continue;
        }
        next.push(incoming);
    }

    for (const group of groupScenesByLocation(breakdown.scenes ?? [])) {
        const incoming = buildSceneAssetFromGroup(group, resolvedStyle);
        const index = findIndex("scene", incoming.name);
        if (index >= 0) {
            next[index] = applyIncomingPrompt(next[index]!, incoming, refreshUntouched, refreshAutoSheets);
            continue;
        }
        next.push(incoming);
    }

    for (const item of breakdown.props) {
        const name = item.name?.trim();
        if (!name) continue;
        const incoming = buildPropAsset(item, resolvedStyle);
        const index = findIndex("prop", name);
        if (index >= 0) {
            next[index] = applyIncomingPrompt(next[index]!, incoming, refreshUntouched, refreshAutoSheets);
            continue;
        }
        next.push(incoming);
    }

    return next;
}

/** Wrap legacy cards and, when a breakdown exists, add missing day/night or outfit plates. */
export function hydrateProductionAssets(state: Pick<ProductionState, "assets" | "breakdown" | "style">): ProductionAsset[] {
    const wrapped = (state.assets ?? []).map((asset) => ensureAssetVariants(asset));
    if (!state.breakdown) return wrapped;
    return syncAssetsFromBreakdown(state.breakdown, wrapped, state.style, { refreshAutoSheets: true });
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
    if (needsSheetFormatMigration(state.assets)) return true;
    return state.assets.some(
        (asset) => canRefreshPrompt(asset) && isLegacyAutoSheetPrompt(asset.prompt),
    );
}

export function needsVariantHydration(assets: ProductionAsset[]): boolean {
    return assets.some((asset) => {
        if (!asset.variants?.length) return true;
        if (asset.kind === "scene" && !asset.variants.some((variant) => variant.slot === "night")) return true;
        return false;
    });
}
