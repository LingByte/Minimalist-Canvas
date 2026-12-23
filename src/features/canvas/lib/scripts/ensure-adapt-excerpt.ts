import { loadNovelAdaptSource } from "./import-novel-script";
import type { ScriptWorkspace } from "./types";

export async function ensureAdaptExcerpt(workspace?: ScriptWorkspace) {
    const current = workspace?.referenceExcerpt?.trim();
    if (current) return current;
    const path = workspace?.referenceBookPath || workspace?.referenceBookId;
    if (!path) return workspace?.idea?.trim() || workspace?.outline?.trim() || "";
    const draft = await loadNovelAdaptSource(path);
    return draft.excerpt;
}
