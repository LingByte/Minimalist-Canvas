import { invoke } from "@tauri-apps/api/core";
import { tempDir, join } from "@tauri-apps/api/path";
import { mkdir, writeFile, remove } from "@tauri-apps/plugin-fs";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { save } from "@tauri-apps/plugin-dialog";
import { nanoid } from "nanoid";

import { isTauri, storageRoot } from "@canvas/services/fs-store";

import { getMediaBlob } from "@canvas/services/file-storage";

import type { ProductionShot, ShotTake } from "./types";

export type AssembleExportProgress = {
    phase: "ensureFfmpeg" | "downloadClips" | "pickOutput" | "concat" | "done";
    current?: number;
    total?: number;
};

async function fetchClipBytes(take: ShotTake): Promise<Uint8Array> {
    if (take.storageKey) {
        const blob = await getMediaBlob(take.storageKey);
        if (blob) return new Uint8Array(await blob.arrayBuffer());
    }
    const url = take.url;
    if (/^https?:\/\//i.test(url)) {
        const response = await tauriFetch(url);
        if (!response.ok) throw new Error(`Failed to download clip (${response.status})`);
        return new Uint8Array(await response.arrayBuffer());
    }
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Failed to read clip (${response.status})`);
    return new Uint8Array(await response.arrayBuffer());
}

/** Included shots with a picked take, in list order. */
export function includedShotTakes(shots: ProductionShot[]) {
    return shots
        .filter((shot) => shot.include && shot.takes.length > 0)
        .map((shot) => {
            const picked = shot.picked ?? shot.takes.length - 1;
            const take = shot.takes[picked];
            return take?.url?.trim() ? { shot, take } : null;
        })
        .filter((item): item is { shot: ProductionShot; take: (typeof shots)[number]["takes"][number] } => Boolean(item));
}

/**
 * Ensure ffmpeg, download included takes to temp files, ask for an output path,
 * then concat with a unified re-encode. Desktop (Tauri) only.
 */
export async function exportAssembledVideo(params: {
    shots: ProductionShot[];
    defaultName?: string;
    onProgress?: (progress: AssembleExportProgress) => void;
}): Promise<string> {
    if (!isTauri()) {
        throw new Error("Assemble export requires the desktop app");
    }
    const clips = includedShotTakes(params.shots);
    if (!clips.length) {
        throw new Error("No included shots with video takes");
    }

    params.onProgress?.({ phase: "ensureFfmpeg" });
    const ffmpegPath = await invoke<string>("ffmpeg_ensure");

    const workRoot = await join(await tempDir(), `mc-assemble-${nanoid(8)}`);
    await mkdir(workRoot, { recursive: true });
    const inputPaths: string[] = [];

    try {
        params.onProgress?.({ phase: "downloadClips", current: 0, total: clips.length });
        for (let index = 0; index < clips.length; index += 1) {
            const bytes = await fetchClipBytes(clips[index].take);
            const path = await join(workRoot, `clip-${String(index + 1).padStart(3, "0")}.mp4`);
            await writeFile(path, bytes);
            inputPaths.push(path);
            params.onProgress?.({ phase: "downloadClips", current: index + 1, total: clips.length });
        }

        params.onProgress?.({ phase: "pickOutput" });
        const exportsDir = await join(await storageRoot(), "exports");
        await mkdir(exportsDir, { recursive: true });
        const defaultPath = await join(exportsDir, params.defaultName || `assemble-${nanoid(6)}.mp4`);
        const output = await save({
            defaultPath,
            filters: [{ name: "MP4", extensions: ["mp4"] }],
        });
        if (!output) {
            throw new DOMException("Aborted", "AbortError");
        }

        params.onProgress?.({ phase: "concat" });
        const written = await invoke<string>("ffmpeg_concat", {
            request: {
                ffmpegPath,
                inputs: inputPaths,
                output,
            },
        });
        params.onProgress?.({ phase: "done" });
        return written;
    } finally {
        try {
            await remove(workRoot, { recursive: true });
        } catch {
            // Best-effort cleanup of temp clips.
        }
    }
}
