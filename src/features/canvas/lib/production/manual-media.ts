import { nanoid } from "nanoid";

import {
    appendVariantCandidate,
    buildCharacterAsset,
    buildPropAsset,
    buildSceneAssetFromGroup,
    ensureAssetVariants,
    selectedVariant,
} from "./asset-variants";
import { DEFAULT_STYLE } from "./prompts";
import type { ProductionAsset, ProductionAssetKind } from "./types";

export function isProductionImageFile(file: Pick<File, "name" | "type">) {
    if (file.type.startsWith("image/")) return true;
    return /\.(avif|bmp|gif|heic|heif|jpe?g|png|webp)$/i.test(file.name);
}

export function uniqueProductionAssetName(name: string, used: Iterable<string>) {
    const taken = new Set([...used].map((item) => item.trim()).filter(Boolean));
    const base = name.trim() || "参考图";
    if (!taken.has(base)) return base;
    let n = 2;
    while (taken.has(`${base} (${n})`)) n += 1;
    return `${base} (${n})`;
}

export function fileStemName(fileName: string, fallback = "参考图") {
    return fileName.replace(/\.[^.]+$/, "").trim() || fallback;
}

export function createBlankProductionAsset(
    kind: ProductionAssetKind,
    name: string,
    style = DEFAULT_STYLE,
): ProductionAsset {
    if (kind === "character") {
        return ensureAssetVariants(
            buildCharacterAsset({ name, role: "", appearance: "", styling: "", episodes: [] }, style),
        );
    }
    if (kind === "scene") {
        return ensureAssetVariants(buildSceneAssetFromGroup({ location: name }, style));
    }
    return ensureAssetVariants(buildPropAsset({ name, type: "", description: "", episodes: [] }, style));
}

export function applyUploadedPlate(
    asset: ProductionAsset,
    image: { url: string; storageKey?: string },
    variantId?: string,
): ProductionAsset {
    const live = ensureAssetVariants(asset);
    const variant = (variantId && live.variants?.find((item) => item.id === variantId)) || selectedVariant(live) || live.variants?.[0];
    if (!variant) {
        return {
            ...live,
            imageUrl: image.url,
            imageStorageKey: image.storageKey,
            adoptedImageUrl: image.url,
            adoptedStorageKey: image.storageKey,
            candidates: [image.url, ...(live.candidates ?? []).filter((url) => url !== image.url)].slice(0, 8),
        };
    }
    const next = appendVariantCandidate(live, variant.id, image.url, image.storageKey);
    return {
        ...next,
        variants: (next.variants ?? []).map((item) =>
            item.id === variant.id
                ? {
                      ...item,
                      adoptedImageUrl: image.url,
                      adoptedStorageKey: image.storageKey,
                  }
                : item,
        ),
        adoptedImageUrl: image.url,
        adoptedStorageKey: image.storageKey,
    };
}

export function createUploadedProductionAsset(input: {
    kind: ProductionAssetKind;
    name: string;
    image: { url: string; storageKey?: string };
    style?: string;
    usedNames?: Iterable<string>;
}): ProductionAsset {
    const name = uniqueProductionAssetName(input.name, input.usedNames ?? []);
    const created = createBlankProductionAsset(input.kind, name, input.style);
    return {
        ...applyUploadedPlate(created, input.image),
        id: created.id || nanoid(10),
        name,
    };
}
