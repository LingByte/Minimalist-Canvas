import type { HarnessFileStore } from "./contracts";

export type FileMutation = { path: string; content: string };

/**
 * Best-effort atomic multi-file commit for abstract file stores.
 * Writes all paths; on failure attempts to restore previous contents for paths already written.
 */
export async function commitAtomicFileSet(
    files: HarnessFileStore,
    mutations: FileMutation[],
): Promise<{ ok: boolean; written: string[]; error?: string }> {
    if (!mutations.length) return { ok: true, written: [] };

    const backups = new Map<string, string | null>();
    const written: string[] = [];

    try {
        for (const m of mutations) {
            const existed = await files.exists(m.path);
            backups.set(m.path, existed ? await files.readText(m.path) : null);
        }
        for (const m of mutations) {
            await files.writeText(m.path, m.content);
            written.push(m.path);
        }
        return { ok: true, written };
    } catch (error) {
        for (const path of [...written].reverse()) {
            const prev = backups.get(path);
            try {
                if (prev === null || prev === undefined) {
                    // Store may not support delete; write empty marker comment.
                    await files.writeText(path, "");
                } else {
                    await files.writeText(path, prev);
                }
            } catch {
                // ignore restore errors
            }
        }
        return {
            ok: false,
            written: [],
            error: error instanceof Error ? error.message : String(error),
        };
    }
}

export function artifactRevisionFromPaths(paths: string[], stamp = Date.now()): string {
    const joined = [...paths].sort().join("|");
    let hash = 0;
    for (let i = 0; i < joined.length; i++) hash = (hash * 31 + joined.charCodeAt(i)) | 0;
    return `rev_${stamp.toString(36)}_${(hash >>> 0).toString(16)}`;
}
