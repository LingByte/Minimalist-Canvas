import { getMediaBlob } from "@canvas/services/file-storage";
import { isTauri, storageRoot } from "@canvas/services/fs-store";
import { getImageBlob } from "@canvas/services/image-storage";
import { getScript } from "@canvas/lib/scripts/script-repository";

import { ensureAssetVariants, resolvedVariantImageUrl } from "./asset-variants";
import { candidateStorageKey, variantImageStorageKey } from "./production-media";
import type { ProductionAsset, ProductionShot, ProductionState } from "./types";

export const PRODUCTIONS_DIR = "productions";

let folderWrite: Promise<unknown> = Promise.resolve();

function enqueueFolderWrite<T>(task: () => Promise<T>): Promise<T> {
    const run = folderWrite.then(task, task);
    folderWrite = run.then(
        () => undefined,
        () => undefined,
    );
    return run;
}

export type ProductionFolderTextFile = {
    path: string;
    kind: "text";
    content: string;
};

export type ProductionFolderMediaFile = {
    path: string;
    kind: "media";
    storageKey: string;
    media: "image" | "video";
};

export type ProductionFolderFile = ProductionFolderTextFile | ProductionFolderMediaFile;

function safeName(value: string, fallback: string, max = 80) {
    const cleaned = value
        .trim()
        .replace(/[\\/:*?"<>|]/g, "_")
        .replace(/\s+/g, " ")
        .slice(0, max);
    return cleaned || fallback;
}

export function productionFolderName(scriptId: string, title: string) {
    const id = safeName(scriptId, "script");
    const named = safeName(title, "", 60);
    return named && named !== id ? `${named} (${id})` : id;
}

function pad(value: number, width = 2) {
    return String(value).padStart(width, "0");
}

function kindFolder(kind: ProductionAsset["kind"]) {
    if (kind === "character") return "资产/人物";
    if (kind === "scene") return "资产/场景";
    return "资产/道具";
}

function mediaExtension(bytes: Uint8Array, fallback: string) {
    if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png";
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
    if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) return "webp";
    if (bytes.length >= 8 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) return "mp4";
    return fallback;
}

function shotMarkdown(shot: ProductionShot, index: number) {
    const lines = [
        `# 第${shot.episode}集 · 镜头 ${pad(index + 1)}`,
        "",
        `- 场次：${shot.scene || "未命名"}`,
        `- 人物：${(shot.characters || []).join("、") || "无"}`,
        `- 道具：${(shot.props || []).join("、") || "无"}`,
        `- 时长：${shot.duration || 0} 秒`,
        "",
        "## 正文",
        "",
        shot.prompt || "",
        "",
    ];
    if (shot.videoPrompt?.trim()) {
        lines.push("## 视频提示词", "", shot.videoPrompt.trim(), "");
    }
    return lines.join("\n");
}

/** Build the human-readable file tree for one production. Media entries are copied separately. */
export function buildProductionFolderFiles(input: {
    scriptId: string;
    title: string;
    scriptContent: string;
    state: ProductionState;
}): ProductionFolderFile[] {
    const files: ProductionFolderFile[] = [];
    const title = input.title.trim() || input.scriptId;
    files.push({
        path: "说明.txt",
        kind: "text",
        content: [
            `剧本：${title}`,
            `剧本 ID：${input.scriptId}`,
            "",
            "这个文件夹是制作台的可查看副本。",
            "资产设定图在「资产」里，分镜在「分镜」里。",
            "应用保存制作台时会更新这里的文件。",
            "",
        ].join("\n"),
    });
    files.push({ path: "标题.txt", kind: "text", content: `${title}\n` });
    files.push({ path: "剧本.txt", kind: "text", content: input.scriptContent || "" });
    files.push({
        path: "制作台.json",
        kind: "text",
        content: `${JSON.stringify({ scriptId: input.scriptId, title, state: input.state }, null, 2)}\n`,
    });
    files.push({
        path: "拆解.json",
        kind: "text",
        content: `${JSON.stringify(input.state.breakdown || { characters: [], scenes: [], props: [] }, null, 2)}\n`,
    });

    for (const raw of input.state.assets || []) {
        const asset = ensureAssetVariants(raw);
        const dir = `${kindFolder(asset.kind)}/${safeName(asset.name, asset.id)}`;
        files.push({ path: `${dir}/设定.txt`, kind: "text", content: `${asset.prompt || ""}\n` });
        files.push({
            path: `${dir}/资产.json`,
            kind: "text",
            content: `${JSON.stringify(asset, null, 2)}\n`,
        });
        for (const variant of asset.variants || []) {
            const plate = safeName(variant.label || variant.slot, variant.slot);
            files.push({ path: `${dir}/${plate}.txt`, kind: "text", content: `${variant.prompt || asset.prompt || ""}\n` });
            const currentKey = variantImageStorageKey(variant);
            if (currentKey) {
                files.push({ path: `${dir}/${plate}.png`, kind: "media", storageKey: currentKey, media: "image" });
            } else if (resolvedVariantImageUrl(variant)) {
                files.push({
                    path: `${dir}/${plate}.url.txt`,
                    kind: "text",
                    content: `${resolvedVariantImageUrl(variant)}\n`,
                });
            }
            (variant.candidates || []).forEach((url, index) => {
                const key = candidateStorageKey(variant, url) || (url.startsWith("image:") ? url : "");
                if (!key || key === currentKey) return;
                files.push({
                    path: `${dir}/${plate}-候选-${pad(index + 1)}.png`,
                    kind: "media",
                    storageKey: key,
                    media: "image",
                });
            });
        }
    }

    const shots = [...(input.state.shots || [])].sort((a, b) => a.episode - b.episode || a.scene.localeCompare(b.scene));
    if (!shots.length) {
        files.push({
            path: "分镜/尚未规划.txt",
            kind: "text",
            content: "这一部还没有分镜。在制作台分镜页规划后，这里会出现每一集的镜头正文和成片。\n",
        });
    }
    const episodeCounts = new Map<number, number>();
    for (const shot of shots) {
        const nextIndex = (episodeCounts.get(shot.episode) || 0) + 1;
        episodeCounts.set(shot.episode, nextIndex);
        const dir = `分镜/第${pad(shot.episode)}集`;
        const stem = `${pad(nextIndex)}-${safeName(shot.scene, shot.id)}`;
        files.push({ path: `${dir}/${stem}.md`, kind: "text", content: shotMarkdown(shot, nextIndex - 1) });
        files.push({ path: `${dir}/${stem}.json`, kind: "text", content: `${JSON.stringify(shot, null, 2)}\n` });
        const take = shot.takes?.[shot.picked ?? 0] || shot.takes?.[0];
        if (take?.storageKey) {
            files.push({ path: `${dir}/${stem}.mp4`, kind: "media", storageKey: take.storageKey, media: "video" });
        }
    }

    return files;
}

async function joinPath(...parts: string[]) {
    const { join } = await import("@tauri-apps/api/path");
    return join(...parts);
}

async function ensureDir(path: string) {
    const { mkdir, exists } = await import("@tauri-apps/plugin-fs");
    if (!(await exists(path))) await mkdir(path, { recursive: true });
}

async function writeText(path: string, content: string) {
    const { writeTextFile } = await import("@tauri-apps/plugin-fs");
    const parent = path.slice(0, Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")));
    if (parent) await ensureDir(parent);
    await writeTextFile(path, content);
}

async function writeBytes(path: string, bytes: Uint8Array) {
    const { writeFile } = await import("@tauri-apps/plugin-fs");
    const parent = path.slice(0, Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")));
    if (parent) await ensureDir(parent);
    await writeFile(path, bytes);
}

async function productionsRoot() {
    return joinPath(await storageRoot(), PRODUCTIONS_DIR);
}

async function scriptFolderTitle(scriptId: string) {
    const script = await getScript(scriptId);
    return script?.title || "";
}

export async function productionFolderDir(scriptId: string, title?: string): Promise<string> {
    const key = scriptId.trim();
    const name = title ?? (await scriptFolderTitle(key));
    return joinPath(await productionsRoot(), productionFolderName(key, name));
}

async function legacyFolderDir(scriptId: string) {
    return joinPath(await productionsRoot(), safeName(scriptId, "script"));
}

async function removeDirIfExists(path: string) {
    const { exists, remove } = await import("@tauri-apps/plugin-fs");
    if (await exists(path)) await remove(path, { recursive: true });
}

async function writeProductionsGuide() {
    const root = await productionsRoot();
    await ensureDir(root);
    await writeText(
        await joinPath(root, "说明.txt"),
        [
            "这里按剧本存放制作台的可查看副本。",
            "打开对应剧本的文件夹后，资产在「资产」里，分镜在「分镜」里。",
            "在制作台页面点「打开文件夹」也可以直接进来。",
            "",
        ].join("\n"),
    );
}

async function copyMedia(file: ProductionFolderMediaFile, destWithoutExt: string) {
    const blob = file.media === "video" ? await getMediaBlob(file.storageKey) : await getImageBlob(file.storageKey);
    if (!blob?.size) return;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (bytes.length < 32) return;
    const ext = mediaExtension(bytes, file.media === "video" ? "mp4" : "png");
    await writeBytes(`${destWithoutExt}.${ext}`, bytes);
}

/** Write a Finder-browsable copy of the current production. Desktop only. */
export async function syncProductionFolder(scriptId: string, state: ProductionState): Promise<string | null> {
    if (!isTauri()) return null;
    const key = scriptId.trim();
    if (!key) return null;
    return enqueueFolderWrite(() => writeProductionFolder(key, state));
}

async function writeProductionFolder(scriptId: string, state: ProductionState): Promise<string> {
    const script = await getScript(scriptId);
    const title = script?.title || scriptId;
    const dir = await productionFolderDir(scriptId, title);
    await writeProductionsGuide();
    await removeDirIfExists(dir);
    await ensureDir(dir);
    const files = buildProductionFolderFiles({
        scriptId,
        title,
        scriptContent: script?.content || "",
        state,
    });
    for (const file of files) {
        const dest = await joinPath(dir, ...file.path.split("/"));
        if (file.kind === "text") {
            await writeText(dest, file.content);
            continue;
        }
        const withoutExt = dest.replace(/\.(png|mp4)$/i, "");
        await copyMedia(file, withoutExt);
    }
    const legacy = await legacyFolderDir(scriptId);
    if (legacy !== dir) await removeDirIfExists(legacy);
    return dir;
}

async function revealFolder(dir: string) {
    await ensureDir(dir);
    const { openPath, revealItemInDir } = await import("@tauri-apps/plugin-opener");
    try {
        await openPath(dir);
        return;
    } catch {
        // Fall through — some hosts prefer reveal.
    }
    await revealItemInDir(dir);
}

export async function openProductionsFolder(): Promise<string | null> {
    if (!isTauri()) return null;
    const dir = await productionsRoot();
    await writeProductionsGuide();
    await revealFolder(dir);
    return dir;
}

export async function openProductionFolder(scriptId: string, state?: ProductionState): Promise<string | null> {
    if (!isTauri()) return null;
    if (state) await syncProductionFolder(scriptId, state);
    const dir = await productionFolderDir(scriptId);
    await revealFolder(dir);
    return dir;
}

export async function removeProductionFolder(scriptId: string): Promise<void> {
    if (!isTauri()) return;
    const key = scriptId.trim();
    if (!key) return;
    await enqueueFolderWrite(async () => {
        await removeDirIfExists(await productionFolderDir(key));
        await removeDirIfExists(await legacyFolderDir(key));
    });
}
