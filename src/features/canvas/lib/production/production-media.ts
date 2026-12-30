import { nanoid } from "nanoid";

import { ensurePublicImageUrl, isPubliclyReachableMediaUrl } from "@canvas/services/ensure-public-media";
import { getMediaBlob, resolveMediaUrl, setMediaBlob, uploadMediaFile } from "@canvas/services/file-storage";
import { isTauri } from "@canvas/services/fs-store";
import { getImageBlob, resolveImageUrl, setImageBlob, uploadImage } from "@canvas/services/image-storage";

import { ensureAssetVariants } from "./asset-variants";
import type { ProductionAsset, ProductionAssetVariant, ProductionState, ShotTake } from "./types";

export type PersistedMedia = {
    url: string;
    storageKey: string;
};

async function fetchRemoteBlob(url: string): Promise<Blob> {
    if (isTauri()) {
        const { fetch } = await import("@tauri-apps/plugin-http");
        const response = await fetch(url);
        if (!response.ok) throw new Error(`media fetch failed: ${response.status}`);
        return response.blob();
    }
    const response = await fetch(url);
    if (!response.ok) throw new Error(`media fetch failed: ${response.status}`);
    return response.blob();
}

export async function materializeMediaBlob(input: string | Blob): Promise<Blob> {
    if (typeof input !== "string") return input;
    const value = input.trim();
    if (!value) throw new Error("empty media");
    if (value.startsWith("data:") || value.startsWith("blob:")) {
        return (await fetch(value)).blob();
    }
    return fetchRemoteBlob(value);
}

async function persistLocalImageFallback(blob: Blob): Promise<PersistedMedia> {
    const storageKey = `image:${nanoid()}`;
    const url = await setImageBlob(storageKey, blob);
    return { url, storageKey };
}

/** Save locally first, then rehost to object storage when configured. */
export async function persistProductionImage(input: string | Blob): Promise<PersistedMedia> {
    try {
        const blob = await materializeMediaBlob(input);
        try {
            const uploaded = await uploadImage(blob);
            return { url: uploaded.url, storageKey: uploaded.storageKey };
        } catch {
            return persistLocalImageFallback(blob);
        }
    } catch (error) {
        if (typeof input === "string" && /^https?:\/\//i.test(input.trim())) {
            const uploaded = await uploadImage(input.trim());
            return { url: uploaded.url, storageKey: uploaded.storageKey };
        }
        throw error;
    }
}

async function persistLocalVideoFallback(blob: Blob): Promise<PersistedMedia> {
    const storageKey = `video:${nanoid()}`;
    const url = await setMediaBlob(storageKey, blob);
    return { url, storageKey };
}

export async function persistProductionVideo(input: string | Blob): Promise<PersistedMedia> {
    try {
        const blob = await materializeMediaBlob(input);
        try {
            const uploaded = await uploadMediaFile(blob, "video");
            return { url: uploaded.url, storageKey: uploaded.storageKey };
        } catch {
            return persistLocalVideoFallback(blob);
        }
    } catch (error) {
        if (typeof input === "string" && (input.startsWith("blob:") || /^https?:\/\//i.test(input.trim()))) {
            const uploaded = await uploadMediaFile(input, "video");
            return { url: uploaded.url, storageKey: uploaded.storageKey };
        }
        throw error;
    }
}

export async function resolveProductionImageUrl(storageKey?: string, fallback = "") {
    if (storageKey) {
        const local = await resolveImageUrl(storageKey, "");
        if (local) return local;
    }
    return fallback;
}

export type ProductionImagePreview = {
    src: string;
    localMissing: boolean;
};

export async function resolveProductionImagePreview(storageKey?: string, fallback = ""): Promise<ProductionImagePreview> {
    if (storageKey) {
        const local = await resolveImageUrl(storageKey, "");
        if (local) return { src: local, localMissing: false };
        return { src: fallback, localMissing: true };
    }
    return { src: fallback, localMissing: false };
}

export type ProductionImageFailReason = {
    code: "empty" | "local-missing" | "local-missing-remote" | "remote" | "decode";
    status?: number;
};

async function probeRemoteImageStatus(url: string): Promise<number | undefined> {
    if (!/^https?:\/\//i.test(url)) return undefined;
    try {
        const doFetch = isTauri()
            ? (await import("@tauri-apps/plugin-http")).fetch
            : fetch;
        let response = await doFetch(url, { method: "HEAD" });
        if (response.status === 405 || response.status === 501 || response.status === 403) {
            response = await doFetch(url, { method: "GET" });
        }
        return response.status;
    } catch {
        return undefined;
    }
}

export async function explainProductionImageFailure(input: {
    storageKey?: string;
    fallback?: string;
    src?: string;
    localMissing?: boolean;
}): Promise<ProductionImageFailReason> {
    const fallback = (input.fallback || "").trim();
    const src = (input.src || "").trim();
    if (!input.storageKey && !fallback && !src) return { code: "empty" };
    if (src.startsWith("blob:") || src.startsWith("data:")) return { code: "decode" };
    const remote = [src, fallback].find((value) => /^https?:\/\//i.test(value)) || "";
    if (remote) {
        const status = await probeRemoteImageStatus(remote);
        return {
            code: input.localMissing || input.storageKey ? "local-missing-remote" : "remote",
            ...(status ? { status } : {}),
        };
    }
    if (input.localMissing || input.storageKey) return { code: "local-missing" };
    return { code: "empty" };
}

export async function resolveProductionVideoUrl(storageKey?: string, fallback = "") {
    if (storageKey) {
        const local = await resolveMediaUrl(storageKey, "");
        if (local) return local;
    }
    return fallback;
}

/** Public URL for model references. Prefer local bytes so expired upstream links are not reused. */
export async function resolveProductionReferenceUrl(storageKey: string | undefined, url: string) {
    const key = storageKey?.trim();
    if (key) {
        const blob = await getImageBlob(key);
        if (blob) return ensurePublicImageUrl({ storageKey: key, url: "" });
    }
    if (isPubliclyReachableMediaUrl(url)) return url;
    return ensurePublicImageUrl({ url, storageKey: key });
}

export function candidateStorageKey(variant: Pick<ProductionAssetVariant, "candidates" | "candidateStorageKeys">, url: string) {
    const index = (variant.candidates ?? []).indexOf(url);
    return index >= 0 ? variant.candidateStorageKeys?.[index] : undefined;
}

export function variantImageStorageKey(
    variant: Pick<
        ProductionAssetVariant,
        | "imageUrl"
        | "adoptedImageUrl"
        | "imageStorageKey"
        | "adoptedStorageKey"
        | "candidates"
        | "candidateStorageKeys"
    >,
) {
    if (variant.adoptedImageUrl?.trim() && variant.adoptedStorageKey) return variant.adoptedStorageKey;
    if (variant.imageUrl?.trim() && variant.imageStorageKey) return variant.imageStorageKey;
    const current = variant.adoptedImageUrl?.trim() || variant.imageUrl?.trim() || "";
    return current ? candidateStorageKey(variant, current) : undefined;
}

async function persistUrlIfNeeded(url: string | undefined, storageKey?: string): Promise<PersistedMedia | null> {
    const value = url?.trim() || "";
    if (!value) return null;
    if (storageKey) {
        const local = await resolveProductionImageUrl(storageKey, "");
        if (local) return { url: value, storageKey };
    }
    if (value.startsWith("blob:")) return null;
    try {
        return await persistProductionImage(value);
    } catch {
        return null;
    }
}

async function persistAssetMedia(asset: ProductionAsset): Promise<ProductionAsset> {
    const live = ensureAssetVariants(asset);
    const variants = [];
    for (const variant of live.variants ?? []) {
        const candidates = [...(variant.candidates ?? [])];
        const candidateStorageKeys = [...(variant.candidateStorageKeys ?? [])];
        while (candidateStorageKeys.length < candidates.length) candidateStorageKeys.push("");
        for (let index = 0; index < candidates.length; index += 1) {
            const persisted = await persistUrlIfNeeded(candidates[index], candidateStorageKeys[index] || undefined);
            if (!persisted) continue;
            candidates[index] = persisted.url;
            candidateStorageKeys[index] = persisted.storageKey;
        }
        const image = await persistUrlIfNeeded(variant.imageUrl, variant.imageStorageKey);
        const adopted = await persistUrlIfNeeded(variant.adoptedImageUrl, variant.adoptedStorageKey);
        variants.push({
            ...variant,
            candidates,
            candidateStorageKeys,
            imageUrl: image?.url ?? variant.imageUrl,
            imageStorageKey: image?.storageKey ?? variant.imageStorageKey,
            adoptedImageUrl: adopted?.url ?? variant.adoptedImageUrl,
            adoptedStorageKey: adopted?.storageKey ?? variant.adoptedStorageKey,
        });
    }
    return ensureAssetVariants({ ...live, variants });
}

async function persistTake(take: ShotTake): Promise<ShotTake> {
    if (take.storageKey) {
        const local = await resolveProductionVideoUrl(take.storageKey, "");
        if (local) return take;
    }
    const url = take.url?.trim();
    if (!url) return take;
    try {
        const persisted = await persistProductionVideo(url);
        return { ...take, url: persisted.url, storageKey: persisted.storageKey };
    } catch {
        return take;
    }
}

/** Rehost existing remote production media so preview no longer depends on upstream links. */
export async function persistProductionStateMedia(state: ProductionState): Promise<ProductionState> {
    const assets = [];
    for (const asset of state.assets) assets.push(await persistAssetMedia(asset));
    const shots = [];
    for (const shot of state.shots) {
        const takes = [];
        for (const take of shot.takes) takes.push(await persistTake(take));
        shots.push({ ...shot, takes });
    }
    return { ...state, assets, shots };
}

export function productionMediaNeedsPersist(state: ProductionState) {
    for (const asset of state.assets) {
        const live = ensureAssetVariants(asset);
        for (const variant of live.variants ?? []) {
            const urls = [variant.imageUrl, variant.adoptedImageUrl, ...(variant.candidates ?? [])].filter(Boolean);
            if (!urls.length) continue;
            if (variant.imageUrl && !variant.imageStorageKey) return true;
            if ((variant.candidates ?? []).some((url, index) => url && !variant.candidateStorageKeys?.[index])) return true;
        }
    }
    return state.shots.some((shot) => shot.takes.some((take) => take.url && !take.storageKey));
}

function mergeVariantMedia(current: ProductionAssetVariant, persisted: ProductionAssetVariant): ProductionAssetVariant {
    const candidates = [...(current.candidates ?? [])];
    const candidateStorageKeys = candidates.map((url, index) => {
        const persistedIndex = (persisted.candidates ?? []).indexOf(url);
        if (persistedIndex >= 0 && persisted.candidateStorageKeys?.[persistedIndex]) {
            return persisted.candidateStorageKeys[persistedIndex]!;
        }
        return current.candidateStorageKeys?.[index] || "";
    });
    const sameImage = Boolean(current.imageUrl && current.imageUrl === persisted.imageUrl);
    const sameAdopted = Boolean(current.adoptedImageUrl && current.adoptedImageUrl === persisted.adoptedImageUrl);
    return {
        ...current,
        candidates,
        candidateStorageKeys,
        imageUrl: sameImage ? persisted.imageUrl : current.imageUrl,
        imageStorageKey: sameImage ? persisted.imageStorageKey : current.imageStorageKey,
        adoptedImageUrl: sameAdopted ? persisted.adoptedImageUrl : current.adoptedImageUrl,
        adoptedStorageKey: sameAdopted ? persisted.adoptedStorageKey : current.adoptedStorageKey,
    };
}

/** Apply rehosted media onto the latest editor snapshot without wiping newer prompt edits. */
export function mergePersistedProductionMedia(current: ProductionState, persisted: ProductionState): ProductionState {
    return {
        ...current,
        assets: current.assets.map((asset) => {
            const next = persisted.assets.find((item) => item.id === asset.id);
            if (!next) return asset;
            const live = ensureAssetVariants(asset);
            const saved = ensureAssetVariants(next);
            return ensureAssetVariants({
                ...live,
                variants: (live.variants ?? []).map((variant) => {
                    const plate = saved.variants?.find((item) => item.id === variant.id);
                    return plate ? mergeVariantMedia(variant, plate) : variant;
                }),
            });
        }),
        shots: current.shots.map((shot) => {
            const next = persisted.shots.find((item) => item.id === shot.id);
            if (!next) return shot;
            return {
                ...shot,
                takes: shot.takes.map((take, index) => {
                    const saved = next.takes[index];
                    if (!saved || saved.url !== take.url && saved.taskId !== take.taskId) return take;
                    return { ...take, url: saved.url, storageKey: saved.storageKey || take.storageKey };
                }),
            };
        }),
    };
}

export async function productionTakeBytes(take: ShotTake): Promise<Blob | null> {
    if (take.storageKey) {
        const blob = await getMediaBlob(take.storageKey);
        if (blob) return blob;
    }
    return null;
}
