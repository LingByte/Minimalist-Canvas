import type { HarnessFileStore } from "./contracts";
import { LONGFORM, volumePath } from "./paths";

export type VolumeDoc = {
    index: number;
    path: string;
    title: string;
    body: string;
    /** Inclusive chapter range hints from frontmatter or headings, if present. */
    chapterStart?: number;
    chapterEnd?: number;
};

const RANGE_RE = /章\s*(\d+)\s*[-~～到至]\s*(\d+)/;

export async function listVolumeDocuments(files: HarnessFileStore): Promise<VolumeDoc[]> {
    const listing = await files.list(LONGFORM.volumesDir).catch(() => ({ files: [] as string[] }));
    const docs: VolumeDoc[] = [];
    for (const file of listing.files) {
        const name = file.split("/").pop() || "";
        const m = name.match(/^volume-(\d+)\.md$/i);
        if (!m) continue;
        const path = file.includes("/") ? file : `${LONGFORM.volumesDir}/${name}`;
        if (!(await files.exists(path))) continue;
        const body = await files.readText(path);
        const index = Number(m[1]);
        const title = body.match(/^#\s+(.+)$/m)?.[1]?.trim() || `第${index}卷`;
        const range = body.match(RANGE_RE);
        docs.push({
            index,
            path,
            title,
            body,
            chapterStart: range ? Number(range[1]) : undefined,
            chapterEnd: range ? Number(range[2]) : undefined,
        });
    }
    docs.sort((a, b) => a.index - b.index);
    return docs;
}

/** Pick the volume that should govern a chapter number (range hints, else sequential fallback). */
export function resolveVolumeForChapter(volumes: VolumeDoc[], chapterNumber: number): VolumeDoc | null {
    if (!volumes.length) return null;
    const ranged = volumes.find(
        (v) =>
            v.chapterStart != null &&
            v.chapterEnd != null &&
            chapterNumber >= v.chapterStart &&
            chapterNumber <= v.chapterEnd,
    );
    if (ranged) return ranged;
    // Even split fallback across volumes when no ranges declared.
    if (volumes.length === 1) return volumes[0];
    const idx = Math.min(volumes.length - 1, Math.max(0, Math.floor((chapterNumber - 1) / 30)));
    return volumes[Math.min(idx, volumes.length - 1)] || volumes[0];
}

export function formatVolumesForPlanner(volumes: VolumeDoc[], active: VolumeDoc | null): string {
    if (!volumes.length) return "（尚无分卷）";
    const blocks = volumes.map((v) => {
        const marker = active && v.path === active.path ? "【当前卷】" : "";
        const range =
            v.chapterStart != null && v.chapterEnd != null ? `（章 ${v.chapterStart}-${v.chapterEnd}）` : "";
        return `${marker}## ${v.title}${range}\n路径：${v.path}\n${v.body.slice(0, 2500)}`;
    });
    return blocks.join("\n\n---\n\n");
}

export { volumePath };
