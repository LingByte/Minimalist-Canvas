import type { ActionResult, HarnessActionId, HarnessFileStore } from "./contracts";

const EPISODE_PATH = ".minimalist/harness/episodes.jsonl";

export type EpisodeRecord = {
    id: string;
    at: string;
    status: "started" | "finished" | "failed";
    actionId: HarnessActionId;
    workId?: string;
    error?: string;
    persistedPaths?: string[];
    artifactRevision?: string;
};

export async function appendEpisode(files: HarnessFileStore, record: EpisodeRecord): Promise<void> {
    let prev = "";
    if (await files.exists(EPISODE_PATH)) {
        try {
            prev = await files.readText(EPISODE_PATH);
        } catch {
            prev = "";
        }
    }
    const line = `${JSON.stringify(record)}\n`;
    await files.writeText(EPISODE_PATH, prev + line);
}

export function episodeFromResult(
    status: "finished" | "failed",
    result: ActionResult,
): EpisodeRecord {
    return {
        id: `ep_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
        at: new Date().toISOString(),
        status,
        actionId: result.actionId,
        workId: result.workId,
        error: result.error,
        persistedPaths: result.persistedPaths,
        artifactRevision: result.artifactRevision,
    };
}
