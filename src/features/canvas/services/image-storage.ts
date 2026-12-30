import { nanoid } from "nanoid";
import i18n from "@canvas/i18n";
import { readImageMeta } from "@canvas/lib/image-utils";
import { publishCloudMediaUrl } from "@canvas/services/cloud-upload-progress";
import { blobStore, isTauri, kvStore } from "@canvas/services/fs-store";
import {
    uploadCanvasMedia,
    assertCanvasMediaUploadSize,
    MAX_CANVAS_UPLOAD_BYTES,
} from "@canvas/services/object-storage";
import { isObjectStorageConfigured, useConfigStore } from "@canvas/stores/use-config-store";

export type UploadedImage = {
    url: string;
    storageKey: string;
    width: number;
    height: number;
    bytes: number;
    mimeType: string;
    pendingRemoteUpload?: boolean;
};

const store = blobStore("image_files");
const imageLogStore = kvStore("image_generation_logs");
const videoLogStore = kvStore("video_generation_logs");
const objectUrls = new Map<string, string>();

export type UploadImageOptions = {
    /** Return the local blob immediately and push the public URL onto the node later. */
    background?: boolean;
    onProgress?: (loaded: number, total: number) => void;
    signal?: AbortSignal;
};

export async function uploadImage(
    input: string | Blob,
    options?: UploadImageOptions | ((uploadedBytes: number, totalBytes: number) => void),
    _scope?: unknown,
): Promise<UploadedImage> {
    const resolvedOptions: UploadImageOptions | undefined =
        typeof options === "function" ? { onProgress: options } : options;
    // Mirrored / public HTTPS urls: keep the URL as durable fallback. Browser fetch can
    // hit CORS on third-party CDNs; Tauri HTTP bypasses that for the local backup.
    if (typeof input === "string" && /^https?:\/\//i.test(input)) {
        const meta = await readImageMeta(input);
        const storageKey = `image:${nanoid()}`;
        // Remote URLs (CDN / signed object-storage links) expire — keep a local copy first
        // so workbench preview can resolve storageKey even when the upstream link dies.
        await cacheRemoteImageLocally(storageKey, input);
        const localBlob = await store.getItem<Blob>(storageKey);
        return {
            url: input,
            storageKey,
            width: meta.width,
            height: meta.height,
            bytes: localBlob?.size || 0,
            mimeType: meta.mimeType || localBlob?.type || "image/png",
        };
    }

    const blob = typeof input === "string" ? await (await fetch(input)).blob() : input;
    const byoConfigured = isObjectStorageConfigured(useConfigStore.getState().objectStorage);
    assertCanvasMediaUploadSize(
        blob.size,
        blob.type,
        input instanceof File ? input.name : "",
        byoConfigured ? MAX_CANVAS_UPLOAD_BYTES : 0,
    );
    const storageKey = `image:${nanoid()}`;
    await store.setItem(storageKey, blob);
    const localUrl = URL.createObjectURL(blob);
    objectUrls.set(storageKey, localUrl);
    const meta = await readImageMeta(localUrl);
    const mimeType = blob.type || meta.mimeType;

    const local: UploadedImage = { url: localUrl, storageKey, width: meta.width, height: meta.height, bytes: blob.size, mimeType };
    const cloud = uploadCanvasMedia(blob, {
        filename: input instanceof File ? input.name : undefined,
        contentType: mimeType,
        purpose: "canvas",
        onProgress: resolvedOptions?.onProgress,
        signal: resolvedOptions?.signal,
        onSuccess: (uploaded) => publishCloudMediaUrl(storageKey, uploaded.accessUrl),
    })
        .then((uploaded) => {
            if (uploaded?.accessUrl) publishCloudMediaUrl(storageKey, uploaded.accessUrl);
            return uploaded;
        })
        .catch((error) => {
            if (isAbortError(error) || resolvedOptions?.signal?.aborted) throw error;
            // BYO cloud storage is required for public reference URLs — don't hide failures.
            if (byoConfigured && !resolvedOptions?.background) throw error;
            return null;
        });

    // Local file is already usable. Cloud upload continues in the background.
    if (resolvedOptions?.background) return local;

    const uploaded = await cloud;
    if (resolvedOptions?.signal?.aborted) {
        const error = new Error("Upload canceled");
        error.name = "AbortError";
        throw error;
    }
    if (uploaded?.accessUrl) return { ...local, url: uploaded.accessUrl };
    if (byoConfigured) {
        throw new Error("Cloud storage upload returned no public URL");
    }
    return local;
}

function isAbortError(error: unknown) {
    return error instanceof Error && (error.name === "AbortError" || /cancel|abort/i.test(error.message));
}

/** Best-effort: pull a remote image URL into the local blob store under a known key. */
async function cacheRemoteImageLocally(storageKey: string, url: string) {
    try {
        if (await store.getItem<Blob>(storageKey)) return;
        const blob = isTauri()
            ? await (await import("@tauri-apps/plugin-http")).fetch(url).then((res) => res.blob())
            : await (await fetch(url)).blob();
        if (!blob.size) return;
        await setImageBlob(storageKey, blob);
    } catch {
        // Preview still uses the remote URL; the backup is best-effort.
    }
}

export async function resolveImageUrl(storageKey?: string, fallback = "", _options?: { cacheMiss?: boolean }) {
    if (!storageKey) return fallback;
    const cached = objectUrls.get(storageKey);
    if (cached) return cached;
    const blob = await store.getItem<Blob>(storageKey);
    if (!blob) return fallback;
    const url = URL.createObjectURL(blob);
    objectUrls.set(storageKey, url);
    return url;
}

export async function getImageBlob(storageKey: string) {
    return store.getItem<Blob>(storageKey);
}

export async function setImageBlob(storageKey: string, blob: Blob) {
    await store.setItem(storageKey, blob);
    const url = URL.createObjectURL(blob);
    objectUrls.set(storageKey, url);
    return url;
}

export async function imageToDataUrl(image: { url?: string; dataUrl?: string; storageKey?: string }) {
    if (image.dataUrl?.startsWith("data:")) return image.dataUrl;
    // Prefer the locally cached blob so image edit APIs get a real data URL without refetching CDN.
    if (image.storageKey) {
        const blob = await store.getItem<Blob>(image.storageKey);
        if (blob) return blobToDataUrl(blob);
    }
    const url = image.dataUrl || image.url || (await resolveImageUrl(image.storageKey, ""));
    if (!url) return "";
    if (url.startsWith("data:")) return url;
    return blobToDataUrl(await (await fetch(url)).blob());
}

export async function deleteStoredImages(keys: Iterable<string>) {
    await Promise.all(
        Array.from(new Set(keys)).map(async (key) => {
            const url = objectUrls.get(key);
            if (url) URL.revokeObjectURL(url);
            objectUrls.delete(key);
            await store.removeItem(key);
        }),
    );
}

export async function cleanupUnusedImages(usedData: unknown) {
    const usedKeys = collectImageStorageKeys(usedData);
    await Promise.all([
        imageLogStore.iterate((value) => {
            collectImageStorageKeys(value, usedKeys);
        }),
        videoLogStore.iterate((value) => {
            collectImageStorageKeys(value, usedKeys);
        }),
    ]);
    const unused: string[] = [];
    await store.iterate((_value, key) => {
        if (!usedKeys.has(key)) unused.push(key);
    });
    await deleteStoredImages(unused);
}

export function collectImageStorageKeys(value: unknown, keys = new Set<string>()) {
    if (!value || typeof value !== "object") return keys;
    if ("storageKey" in value && typeof value.storageKey === "string" && value.storageKey.startsWith("image:")) keys.add(value.storageKey);
    if ("imageStorageKey" in value && typeof value.imageStorageKey === "string" && value.imageStorageKey.startsWith("image:")) {
        keys.add(value.imageStorageKey);
    }
    if ("adoptedStorageKey" in value && typeof value.adoptedStorageKey === "string" && value.adoptedStorageKey.startsWith("image:")) {
        keys.add(value.adoptedStorageKey);
    }
    if ("candidateStorageKeys" in value && Array.isArray(value.candidateStorageKeys)) {
        for (const key of value.candidateStorageKeys) {
            if (typeof key === "string" && key.startsWith("image:")) keys.add(key);
        }
    }
    Object.values(value).forEach((item) => (Array.isArray(item) ? item.forEach((child) => collectImageStorageKeys(child, keys)) : collectImageStorageKeys(item, keys)));
    return keys;
}

function blobToDataUrl(blob: Blob) {
    return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error(i18n.t("common.imageReadFailed")));
        reader.readAsDataURL(blob);
    });
}
