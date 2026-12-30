import { nanoid } from "nanoid";

import {
    CHARACTER_SHEET_SHOT,
    DEFAULT_ASSET_RATIO,
    characterPrompt,
    lockPromptRatio,
    normalizeAssetRatio,
    propPrompt,
    scenePrompt,
    shotReferences,
} from "./prompts";
import type {
    AssetVariantSlot,
    BreakdownCharacter,
    BreakdownOutfit,
    BreakdownScene,
    ProductionAsset,
    ProductionAssetVariant,
    ProductionShot,
    ScriptBreakdown,
} from "./types";

const join = (...parts: (string | undefined)[]) =>
    parts
        .map((part) => part?.trim())
        .filter(Boolean)
        .join("，");

export function resolvedVariantImageUrl(
    variant: Pick<ProductionAssetVariant, "imageUrl" | "adoptedImageUrl" | "candidates">,
): string {
    const adopted = variant.adoptedImageUrl?.trim();
    if (adopted) return adopted;
    const selected = variant.imageUrl?.trim();
    if (selected) return selected;
    const first = variant.candidates?.find((url) => url?.trim());
    return first?.trim() ?? "";
}

/** Prefer selected variant image; fall back to any plate, then legacy root fields. */
export function resolvedAssetImageUrl(
    asset: Pick<ProductionAsset, "imageUrl" | "adoptedImageUrl" | "candidates" | "variants" | "selectedVariantId">,
): string {
    const variants = asset.variants;
    if (variants?.length) {
        const selected = variants.find((item) => item.id === asset.selectedVariantId) ?? variants[0];
        const fromSelected = selected ? resolvedVariantImageUrl(selected) : "";
        if (fromSelected) return fromSelected;
        for (const variant of variants) {
            const url = resolvedVariantImageUrl(variant);
            if (url) return url;
        }
    }
    const adopted = asset.adoptedImageUrl?.trim();
    if (adopted) return adopted;
    const selected = asset.imageUrl?.trim();
    if (selected) return selected;
    const first = asset.candidates?.find((url) => url?.trim());
    return first?.trim() ?? "";
}

export function selectedVariant(asset: ProductionAsset): ProductionAssetVariant | undefined {
    const normalized = ensureAssetVariants(asset);
    return (
        normalized.variants?.find((item) => item.id === normalized.selectedVariantId) ?? normalized.variants?.[0]
    );
}

function uniqueCanonicalSlots(kind: ProductionAsset["kind"]): AssetVariantSlot[] {
    if (kind === "character") return ["outfit_a", "outfit_b"];
    if (kind === "scene") return ["day", "night"];
    return [];
}

function repairDuplicateCanonicalSlots(
    kind: ProductionAsset["kind"],
    variants: ProductionAssetVariant[],
): ProductionAssetVariant[] {
    const unique = uniqueCanonicalSlots(kind);
    if (!unique.length) return variants;
    const taken = new Set<AssetVariantSlot>();
    let changed = false;
    const next = variants.map((variant) => {
        if (!unique.includes(variant.slot)) return variant;
        if (!taken.has(variant.slot)) {
            taken.add(variant.slot);
            return variant;
        }
        changed = true;
        if (kind === "character") {
            const free = unique.find((slot) => !taken.has(slot));
            if (free) {
                taken.add(free);
                return { ...variant, slot: free };
            }
        }
        return { ...variant, slot: "default" as const };
    });
    return changed ? next : variants;
}

export function syncRootFromSelected(asset: ProductionAsset): ProductionAsset {
    const variant =
        asset.variants?.find((item) => item.id === asset.selectedVariantId) ?? asset.variants?.[0];
    if (!variant) return asset;
    return {
        ...asset,
        prompt: variant.prompt || asset.prompt,
        candidates: variant.candidates ?? [],
        candidateStorageKeys: variant.candidateStorageKeys,
        imageUrl: variant.imageUrl,
        imageStorageKey: variant.imageStorageKey,
        adoptedImageUrl: variant.adoptedImageUrl,
        adoptedStorageKey: variant.adoptedStorageKey,
        localAssetId: variant.localAssetId ?? asset.localAssetId,
    };
}

function upgradeCharacterSheetWording(prompt: string): string {
    const next = prompt.replaceAll("全身正面定妆", "四视图定妆");
    if (!next.includes("四视图定妆") || next.includes(CHARACTER_SHEET_SHOT)) {
        return next;
    }
    return next.replaceAll("四视图定妆", CHARACTER_SHEET_SHOT);
}

function withAssetRatio(asset: ProductionAsset): ProductionAsset {
    const ratio = normalizeAssetRatio(asset.ratio);
    return {
        ...asset,
        ratio,
        prompt: lockPromptRatio(asset.prompt ?? "", ratio),
        variants: asset.variants?.map((variant) => ({
            ...variant,
            prompt: lockPromptRatio(variant.prompt ?? "", ratio),
        })),
    };
}

/** Apply a user-chosen sheet ratio and rewrite prompt ratio phrases. */
export function applyAssetRatio(asset: ProductionAsset, ratio: string): ProductionAsset {
    return ensureAssetVariants({ ...asset, ratio: normalizeAssetRatio(ratio) });
}

function alignCandidateKeys(candidates: string[], keys?: string[]) {
    return candidates.map((_, index) => keys?.[index] || "");
}

function withCharacterSheetWording(asset: ProductionAsset): ProductionAsset {
    if (asset.kind !== "character") return asset;
    return {
        ...asset,
        prompt: upgradeCharacterSheetWording(asset.prompt ?? ""),
        variants: asset.variants?.map((variant) => ({
            ...variant,
            prompt: upgradeCharacterSheetWording(variant.prompt ?? ""),
        })),
    };
}

/** Ensure every asset has at least one variant (legacy → wrap root image). */
export function ensureAssetVariants(raw: ProductionAsset): ProductionAsset {
    const locked = withCharacterSheetWording(withAssetRatio(raw));
    if (locked.variants?.length) {
        const variants = repairDuplicateCanonicalSlots(
            locked.kind,
            locked.variants.map((variant) => {
                let candidates = variant.candidates ?? [];
                if (!candidates.length && variant.imageUrl) candidates = [variant.imageUrl];
                return {
                    ...variant,
                    candidates,
                    candidateStorageKeys: alignCandidateKeys(candidates, variant.candidateStorageKeys),
                };
            }),
        );
        const selectedVariantId =
            locked.selectedVariantId && variants.some((item) => item.id === locked.selectedVariantId)
                ? locked.selectedVariantId
                : variants[0].id;
        return syncRootFromSelected({ ...locked, variants, selectedVariantId });
    }
    let slot: AssetVariantSlot = "default";
    let label = "默认";
    if (locked.kind === "scene") {
        slot = "day";
        label = "日";
    } else if (locked.kind === "character") {
        slot = "outfit_a";
        label = "服装A";
    }
    const variant: ProductionAssetVariant = {
        id: `legacy-${locked.id}`,
        slot,
        label,
        prompt: locked.prompt,
        candidates: locked.candidates ?? [],
        candidateStorageKeys: alignCandidateKeys(locked.candidates ?? [], locked.candidateStorageKeys),
        imageUrl: locked.imageUrl,
        imageStorageKey: locked.imageStorageKey,
        adoptedImageUrl: locked.adoptedImageUrl,
        adoptedStorageKey: locked.adoptedStorageKey,
        localAssetId: locked.localAssetId,
    };
    return {
        ...locked,
        variants: [variant],
        selectedVariantId: variant.id,
    };
}

export function patchAssetVariant(
    asset: ProductionAsset,
    variantId: string,
    patch: Partial<ProductionAssetVariant>,
): ProductionAsset {
    const base = ensureAssetVariants(asset);
    const variants = (base.variants ?? []).map((item) => (item.id === variantId ? { ...item, ...patch } : item));
    return syncRootFromSelected({ ...base, variants });
}

export function appendVariantCandidate(
    asset: ProductionAsset,
    variantId: string,
    url: string,
    storageKey?: string,
): ProductionAsset {
    const base = ensureAssetVariants(asset);
    const variants = (base.variants ?? []).map((item) => {
        if (item.id !== variantId) return item;
        const previous = (item.candidates ?? []).map((existing, index) => ({
            url: existing,
            key: item.candidateStorageKeys?.[index] || "",
        }));
        const next = [{ url, key: storageKey || "" }, ...previous.filter((row) => row.url !== url)]
            .filter((row) => row.url)
            .slice(0, 8);
        return {
            ...item,
            candidates: next.map((row) => row.url),
            candidateStorageKeys: next.map((row) => row.key),
            imageUrl: url,
            imageStorageKey: storageKey || item.imageStorageKey,
        };
    });
    return syncRootFromSelected({ ...base, variants });
}

function remainingPlateImage(variant: ProductionAssetVariant, candidates: string[]) {
    const current = variant.imageUrl?.trim();
    if (current && candidates.includes(current)) return current;
    const adopted = variant.adoptedImageUrl?.trim();
    if (adopted && candidates.includes(adopted)) return adopted;
    return candidates[0];
}

function keyForUrl(variant: ProductionAssetVariant, url: string | undefined) {
    if (!url) return undefined;
    if (variant.imageUrl === url && variant.imageStorageKey) return variant.imageStorageKey;
    if (variant.adoptedImageUrl === url && variant.adoptedStorageKey) return variant.adoptedStorageKey;
    const index = (variant.candidates ?? []).indexOf(url);
    return index >= 0 ? variant.candidateStorageKeys?.[index] : undefined;
}

function applyCandidateList(variant: ProductionAssetVariant, candidates: string[]): ProductionAssetVariant {
    const next = candidates.filter(Boolean);
    const imageUrl = remainingPlateImage(variant, next);
    const adoptedKept = Boolean(variant.adoptedImageUrl && next.includes(variant.adoptedImageUrl));
    return {
        ...variant,
        candidates: next,
        candidateStorageKeys: next.map((url) => keyForUrl(variant, url) || ""),
        imageUrl,
        imageStorageKey: keyForUrl(variant, imageUrl),
        adoptedImageUrl: adoptedKept ? variant.adoptedImageUrl : undefined,
        adoptedStorageKey: adoptedKept ? variant.adoptedStorageKey : undefined,
        localAssetId: adoptedKept ? variant.localAssetId : undefined,
    };
}

/** Drop one candidate. If it was the current plate, fall back to another remaining image. */
export function removeVariantCandidate(asset: ProductionAsset, variantId: string, url: string): ProductionAsset {
    const target = url.trim();
    if (!target) return asset;
    const live = ensureAssetVariants(asset);
    const variant = live.variants?.find((item) => item.id === variantId);
    if (!variant) return live;
    return patchAssetVariant(
        live,
        variantId,
        applyCandidateList(
            variant,
            (variant.candidates ?? []).filter((item) => item !== target),
        ),
    );
}

/** Keep the current/adopted plate and drop unused candidates. */
export function pruneVariantCandidates(asset: ProductionAsset, variantId: string): ProductionAsset {
    const live = ensureAssetVariants(asset);
    const variant = live.variants?.find((item) => item.id === variantId);
    if (!variant) return live;
    const keep = resolvedVariantImageUrl(variant);
    return patchAssetVariant(live, variantId, applyCandidateList(variant, keep ? [keep] : []));
}

export function clampCharacterOutfits(outfits: BreakdownOutfit[] | undefined): BreakdownOutfit[] {
    if (!Array.isArray(outfits)) return [];
    const valid = outfits
        .filter(
            (item) =>
                typeof item?.styling === "string" &&
                item.styling.trim() &&
                typeof item?.evidence === "string" &&
                item.evidence.trim(),
        )
        .slice(0, 2);
    return valid.length >= 2 ? valid : [];
}

function isNightTime(time: string) {
    return /夜|晚上|夜里|夜晚|凌晨|午夜|night|evening|dusk/i.test(time);
}

function isDayTime(time: string) {
    return /日|晨|早|午|黄昏|傍晚|白天|清晨|day|morning|afternoon|noon/i.test(time);
}

type SceneGroup = {
    location: string;
    day?: BreakdownScene;
    night?: BreakdownScene;
    base?: BreakdownScene;
};

export function groupScenesByLocation(scenes: BreakdownScene[]): SceneGroup[] {
    const map = new Map<string, SceneGroup>();
    for (const scene of scenes) {
        const location = scene.location?.trim();
        if (!location) continue;
        const key = location.replaceAll(/\s+/g, "").toLowerCase();
        const group = map.get(key) ?? { location };
        const time = scene.time ?? "";
        if (isNightTime(time)) group.night = scene;
        else if (isDayTime(time)) group.day = scene;
        else group.base = scene;
        map.set(key, group);
    }
    return [...map.values()];
}

function episodeHint(episodes: number[] | undefined) {
    if (!episodes?.length) return undefined;
    const sorted = [...episodes].sort((a, b) => a - b);
    if (sorted.length === 1) return `ep${sorted[0]}`;
    return `ep${sorted[0]}-${sorted.at(-1)}`;
}

function looksEnglishPrompt(prompt: string) {
    return Boolean(prompt.trim()) && !/[\u4e00-\u9fff]/.test(prompt);
}

function nightPromptFromDay(dayPrompt: string) {
    if (looksEnglishPrompt(dayPrompt)) {
        return join(
            dayPrompt,
            "Night version of the same location and set dressing. Change lighting to night. Keep architecture, furniture, and camera identical. No people.",
        );
    }
    return join(dayPrompt, "改成夜间光线与氛围，保持同一空间结构与陈设，无人物");
}

function outfitBPrompt(basePrompt: string, styling: string) {
    if (looksEnglishPrompt(basePrompt)) {
        return join(
            basePrompt,
            styling ? `Change clothing to: ${styling}` : "",
            "Keep the same face, body, and hair. Do not copy clothing from any reference image.",
        );
    }
    return join(
        basePrompt,
        styling,
        "参考图只锁定同一人的脸型、五官、体型和发型，服装必须换成上面描述的新造型，禁止复制参考图的衣服款式与颜色",
    );
}

export function buildSceneAssetFromGroup(group: SceneGroup, style: string): ProductionAsset {
    const daySource = group.day ?? group.base ?? group.night;
    const nightSource = group.night ?? group.base ?? group.day;
    const dayId = nanoid(10);
    const nightId = nanoid(10);
    const dayPrompt = daySource ? scenePrompt({ ...daySource, time: daySource.time || "日" }, style) : scenePrompt(
        {
            location: group.location,
            time: "日",
            interior: "内",
            description: "",
            lighting: "白天自然光",
            episodes: [],
        },
        style,
    );
    const nightPrompt = group.night
        ? scenePrompt({ ...group.night, time: group.night.time || "夜" }, style)
        : nightPromptFromDay(dayPrompt);
    const day: ProductionAssetVariant = {
        id: dayId,
        slot: "day",
        label: "日",
        prompt: dayPrompt,
        episodeHint: episodeHint(daySource?.episodes),
        candidates: [],
    };
    const night: ProductionAssetVariant = {
        id: nightId,
        slot: "night",
        label: "夜",
        prompt: nightPrompt,
        episodeHint: episodeHint((group.night ?? nightSource)?.episodes),
        candidates: [],
    };
    return syncRootFromSelected({
        id: nanoid(10),
        kind: "scene",
        name: group.location,
        prompt: dayPrompt,
        ratio: DEFAULT_ASSET_RATIO,
        candidates: [],
        variants: [day, night],
        selectedVariantId: dayId,
    });
}

export function buildCharacterAsset(item: BreakdownCharacter, style: string): ProductionAsset {
    const outfits = clampCharacterOutfits(item.outfits);
    const name = item.name.trim();
    if (outfits.length >= 2) {
        const aId = nanoid(10);
        const bId = nanoid(10);
        const a = outfits[0]!;
        const b = outfits[1]!;
        const aPrompt = characterPrompt({ ...item, styling: a.styling || item.styling }, style);
        const bBase = characterPrompt({ ...item, styling: b.styling || item.styling }, style);
        const bPrompt = outfitBPrompt(bBase, b.styling);
        return syncRootFromSelected({
            id: nanoid(10),
            kind: "character",
            name,
            prompt: aPrompt,
            ratio: DEFAULT_ASSET_RATIO,
            ...(item.voice?.trim() ? { voice: item.voice.trim() } : {}),
            candidates: [],
            variants: [
                {
                    id: aId,
                    slot: "outfit_a",
                    label: a.label?.trim() || "服装A",
                    prompt: aPrompt,
                    evidence: a.evidence,
                    episodeHint: episodeHint(a.episodes),
                    candidates: [],
                },
                {
                    id: bId,
                    slot: "outfit_b",
                    label: b.label?.trim() || "服装B",
                    prompt: bPrompt,
                    evidence: b.evidence,
                    episodeHint: episodeHint(b.episodes),
                    candidates: [],
                },
            ],
            selectedVariantId: aId,
        });
    }
    const prompt = characterPrompt(item, style);
    const variantId = nanoid(10);
    return syncRootFromSelected({
        id: nanoid(10),
        kind: "character",
        name,
        prompt,
        ratio: DEFAULT_ASSET_RATIO,
        ...(item.voice?.trim() ? { voice: item.voice.trim() } : {}),
        candidates: [],
        variants: [
            {
                id: variantId,
                slot: "outfit_a",
                label: "服装A",
                prompt,
                candidates: [],
            },
        ],
        selectedVariantId: variantId,
    });
}

export function buildPropAsset(item: ScriptBreakdown["props"][number], style: string): ProductionAsset {
    const prompt = propPrompt(item, style);
    const variantId = nanoid(10);
    return syncRootFromSelected({
        id: nanoid(10),
        kind: "prop",
        name: item.name.trim(),
        prompt,
        ratio: DEFAULT_ASSET_RATIO,
        candidates: [],
        variants: [
            {
                id: variantId,
                slot: "default",
                label: "默认",
                prompt,
                candidates: [],
            },
        ],
        selectedVariantId: variantId,
    });
}

export function importAssetsFromBreakdown(breakdown: ScriptBreakdown, style: string): ProductionAsset[] {
    const characters = (breakdown.characters ?? [])
        .filter((item) => item.name?.trim())
        .map((item) => buildCharacterAsset(item, style));
    const scenes = groupScenesByLocation(breakdown.scenes ?? []).map((group) => buildSceneAssetFromGroup(group, style));
    const props = (breakdown.props ?? []).filter((item) => item.name?.trim()).map((item) => buildPropAsset(item, style));
    return [...characters, ...scenes, ...props];
}

/**
 * Merge a freshly built card onto an existing same-name asset: keep drawn
 * plates, add missing day/night or outfit slots from the incoming template.
 */
export function upgradeAssetWithIncoming(existing: ProductionAsset, incoming: ProductionAsset): ProductionAsset {
    const base = ensureAssetVariants(existing);
    const next = ensureAssetVariants(incoming);
    const variants = [...(base.variants ?? [])];
    let changed = false;
    for (const plate of next.variants ?? []) {
        const curIndex = variants.findIndex((item) => item.slot === plate.slot);
        if (curIndex < 0) {
            variants.push({
                ...plate,
                id: nanoid(10),
                candidates: [],
                imageUrl: undefined,
                adoptedImageUrl: undefined,
                localAssetId: undefined,
            });
            changed = true;
            continue;
        }
        const cur = variants[curIndex];
        if (!cur || resolvedVariantImageUrl(cur)) continue;
        const patched = {
            ...cur,
            prompt: cur.prompt.trim() ? cur.prompt : plate.prompt,
            evidence: plate.evidence ?? cur.evidence,
            episodeHint: plate.episodeHint ?? cur.episodeHint,
            label: cur.label.trim() ? cur.label : plate.label,
        };
        if (
            patched.prompt !== cur.prompt ||
            patched.evidence !== cur.evidence ||
            patched.episodeHint !== cur.episodeHint ||
            patched.label !== cur.label
        ) {
            variants[curIndex] = patched;
            changed = true;
        }
    }
    if (incoming.kind === "character" && incoming.voice?.trim() && !base.voice?.trim()) changed = true;
    if (!changed) return base;
    return syncRootFromSelected({
        ...base,
        voice: base.voice?.trim() || incoming.voice,
        variants,
        selectedVariantId: variants.find((item) => item.id === base.selectedVariantId)?.id ?? variants[0]?.id,
    });
}

export function variantDrawOrder(asset: ProductionAsset): ProductionAssetVariant[] {
    const variants = ensureAssetVariants(asset).variants ?? [];
    const rank = (slot: AssetVariantSlot) => {
        if (slot === "day" || slot === "outfit_a" || slot === "default") return 0;
        if (slot === "night" || slot === "outfit_b") return 1;
        return 2;
    };
    return [...variants].sort((a, b) => rank(a.slot) - rank(b.slot));
}

/** Reference URL for dependent plates (night←day, outfit_b←outfit_a). */
export function variantReferenceUrl(asset: ProductionAsset, variant: ProductionAssetVariant): string | undefined {
    const variants = ensureAssetVariants(asset).variants ?? [];
    if (variant.slot === "night") {
        const day = variants.find((item) => item.slot === "day");
        return day ? resolvedVariantImageUrl(day) || undefined : undefined;
    }
    if (variant.slot === "outfit_b") {
        const a = variants.find((item) => item.slot === "outfit_a");
        return a ? resolvedVariantImageUrl(a) || undefined : undefined;
    }
    return undefined;
}

export function pickVariantForShot(asset: ProductionAsset, shot: ProductionShot): ProductionAssetVariant {
    const normalized = ensureAssetVariants(asset);
    const variants = normalized.variants ?? [];
    if (asset.kind === "scene") {
        const header = shot.scene ?? "";
        const wantNight = /(?:^|\s)夜(?:\s|$)|[-－]\s*夜\s*[-－]|\bnight\b/i.test(header);
        const slot = wantNight ? "night" : "day";
        const bySlot = variants.find((item) => item.slot === slot);
        if (bySlot && resolvedVariantImageUrl(bySlot)) return bySlot;
        const fallback = variants.find((item) => resolvedVariantImageUrl(item));
        if (fallback) return fallback;
        if (bySlot) return bySlot;
    }
    return variants.find((item) => item.id === normalized.selectedVariantId) ?? variants[0]!;
}

export function resolvedShotAssetImageUrl(asset: ProductionAsset, shot: ProductionShot): string {
    const variant = pickVariantForShot(asset, shot);
    return resolvedVariantImageUrl(variant) || resolvedAssetImageUrl(asset);
}

/** Bound assets whose plate for this shot currently has an image, in 图N send order. */
export function shotImageReferences(shot: ProductionShot, assets: ProductionAsset[]): ProductionAsset[] {
    return shotReferences([shot], assets).filter((asset) => Boolean(resolvedShotAssetImageRef(asset, shot).url));
}

export function resolvedShotAssetImageRef(asset: ProductionAsset, shot: ProductionShot): { url: string; storageKey?: string } {
    const variant = pickVariantForShot(asset, shot);
    const url = resolvedVariantImageUrl(variant) || resolvedAssetImageUrl(asset);
    const storageKey =
        variant.adoptedImageUrl?.trim() === url
            ? variant.adoptedStorageKey
            : variant.imageUrl?.trim() === url
              ? variant.imageStorageKey
              : undefined;
    const candidateIndex = (variant.candidates ?? []).indexOf(url);
    return {
        url,
        storageKey: storageKey || (candidateIndex >= 0 ? variant.candidateStorageKeys?.[candidateIndex] : undefined),
    };
}

export function variantDrawPrompt(variant: Pick<ProductionAssetVariant, "slot" | "prompt">, fallback: string) {
    const base = (variant.prompt || fallback).trim();
    if (variant.slot === "outfit_b" && !base.includes("禁止复制参考图的衣服") && !/do not copy clothing/i.test(base)) {
        return `${base}。参考图只锁定同一人的脸型、五官、体型和发型，服装必须换成提示词里的新造型，禁止复制参考图的衣服款式与颜色`;
    }
    if (variant.slot === "night" && !base.includes("禁止保持白天") && !/night version/i.test(base)) {
        return `${base}。参考图只锁定空间结构与陈设，必须改成夜间光线与氛围，禁止保持白天的亮度与色温`;
    }
    return base;
}

export function countMultiVariantAssets(assets: ProductionAsset[]) {
    let characters = 0;
    let scenes = 0;
    for (const asset of assets) {
        const variants = asset.variants ?? [];
        if (variants.length < 2) continue;
        if (asset.kind === "character") characters += 1;
        if (asset.kind === "scene") scenes += 1;
    }
    return { characters, scenes };
}

export function assetPlatesReady(asset: ProductionAsset): boolean {
    const live = ensureAssetVariants(asset);
    return (live.variants ?? []).every((variant) => Boolean(resolvedVariantImageUrl(variant)));
}
