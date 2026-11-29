import type { HarnessFileStore } from "./contracts";

function normalizeWorkRoot(raw: string): string {
    const trimmed = raw.trim().replace(/^\/+/, "");
    if (!trimmed) return "";
    if (trimmed.startsWith("works/")) return trimmed.replace(/\/+$/, "");
    return `works/${trimmed}`;
}

/** Prefer explicit workId, else the latest works/<id> matching profile or folder prefix. */
export async function resolveWorkRoot(
    files: HarnessFileStore,
    args: Record<string, unknown>,
    hint?: { profileId?: string; prefix?: string },
): Promise<string> {
    const given = String(args.workId || args.id || "").trim();
    if (given) return normalizeWorkRoot(given);

    const listing = await files.list("works").catch(() => ({ files: [] as string[], directories: [] as string[] }));
    const candidates = listing.directories
        .map((dir) => (dir.startsWith("works/") ? dir : `works/${dir.split("/").pop() || dir}`))
        .filter(Boolean);

    const matched: string[] = [];
    for (const root of candidates) {
        const name = root.split("/").pop() || "";
        if (hint?.prefix && name.startsWith(hint.prefix)) {
            matched.push(root);
            continue;
        }
        if (!hint?.profileId) continue;
        const manifestPath = `${root}/work.json`;
        if (!(await files.exists(manifestPath))) continue;
        try {
            const parsed = JSON.parse(await files.readText(manifestPath)) as { profileId?: string };
            if (parsed.profileId === hint.profileId) matched.push(root);
        } catch {
            // skip bad manifest
        }
    }
    const pool = matched.length ? matched : hint?.prefix ? [] : candidates;
    return pool[pool.length - 1] || "";
}
