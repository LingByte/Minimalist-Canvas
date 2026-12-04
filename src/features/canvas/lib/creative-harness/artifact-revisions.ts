import type { ActionResult, HarnessFileStore } from "./contracts";
import { LONGFORM } from "./paths";

export type ArtifactRevisionStatus = "candidate" | "current" | "superseded";

export type ArtifactRevision = {
    id: string;
    parentRevisionId: string | null;
    path: string;
    snapshotPath?: string;
    contentType: string;
    status: ArtifactRevisionStatus;
    checksum: string;
    byteLength: number;
    episodeId?: string;
    createdAt: string;
};

export type ArtifactManifest = {
    id: string;
    kind: string;
    currentRevisionId: string | null;
    revisions: ArtifactRevision[];
    metadata?: Record<string, unknown>;
};

export type WorkManifestV2 = {
    version: 2;
    id?: string;
    title?: string;
    profileId: string;
    status?: string;
    artifacts: ArtifactManifest[];
    createdAt?: string;
    updatedAt?: string;
    metadata?: Record<string, unknown>;
};

export class ArtifactRevisionConflictError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "ArtifactRevisionConflictError";
    }
}

const TEXT_ENCODER = new TextEncoder();

export function artifactIdForPath(path: string): string {
    return path
        .replace(/\\/g, "/")
        .replace(/^\.\//, "")
        .replace(/[^a-zA-Z0-9._/-]+/g, "_")
        .replace(/\//g, "__");
}

export function revisionSnapshotPath(artifactId: string, revisionId: string, ext = "md"): string {
    return `.minimalist/harness/revisions/${artifactId}/${revisionId}.${ext}`;
}

export async function sha256Checksum(content: string | Uint8Array): Promise<string> {
    const source = typeof content === "string" ? TEXT_ENCODER.encode(content) : content;
    const bytes = new Uint8Array(source.byteLength);
    bytes.set(source);
    if (globalThis.crypto?.subtle) {
        const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
        return `sha256:${bufferToHex(new Uint8Array(digest))}`;
    }
    // Node fallback (vitest)
    const { createHash } = await import("node:crypto");
    return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

function bufferToHex(bytes: Uint8Array) {
    return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function revisionIdFromChecksum(checksum: string): string {
    const hex = checksum.replace(/^sha256:/i, "");
    return `rev-${hex.slice(0, 16)}`;
}

export async function readWorkManifest(files: HarnessFileStore): Promise<WorkManifestV2> {
    if (!(await files.exists(LONGFORM.workManifest))) {
        return emptyManifest();
    }
    try {
        const raw = JSON.parse(await files.readText(LONGFORM.workManifest)) as Record<string, unknown>;
        return migrateWorkManifest(raw);
    } catch {
        return emptyManifest();
    }
}

export function emptyManifest(title = "", profileId = "longform-novel"): WorkManifestV2 {
    const now = new Date().toISOString();
    return {
        version: 2,
        id: "default",
        title,
        profileId,
        status: "draft",
        artifacts: [],
        createdAt: now,
        updatedAt: now,
    };
}

export function migrateWorkManifest(raw: Record<string, unknown>): WorkManifestV2 {
    const now = new Date().toISOString();
    if (Number(raw.version) >= 2 && Array.isArray(raw.artifacts)) {
        return {
            version: 2,
            id: String(raw.id || "default"),
            title: typeof raw.title === "string" ? raw.title : undefined,
            profileId: String(raw.profileId || "longform-novel"),
            status: typeof raw.status === "string" ? raw.status : "draft",
            artifacts: raw.artifacts as ArtifactManifest[],
            createdAt: typeof raw.createdAt === "string" ? raw.createdAt : now,
            updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : now,
            metadata: (raw.metadata as Record<string, unknown>) || undefined,
        };
    }
    return {
        version: 2,
        id: String(raw.id || "default"),
        title: typeof raw.title === "string" ? raw.title : undefined,
        profileId: String(raw.profileId || "longform-novel"),
        status: typeof raw.status === "string" ? raw.status : "draft",
        artifacts: [],
        createdAt: typeof raw.createdAt === "string" ? raw.createdAt : now,
        updatedAt: now,
        metadata: (raw.metadata as Record<string, unknown>) || undefined,
    };
}

export async function writeWorkManifest(files: HarnessFileStore, manifest: WorkManifestV2): Promise<void> {
    const next = { ...manifest, version: 2 as const, updatedAt: new Date().toISOString() };
    await files.writeText(LONGFORM.workManifest, `${JSON.stringify(next, null, 2)}\n`);
}

export type AcceptArtifactInput = {
    path: string;
    content: string;
    kind?: string;
    expectedRevisionId?: string | null;
    episodeId?: string;
    accept?: boolean;
};

export type AcceptArtifactResult = {
    artifactId: string;
    revisionId: string;
    previousRevisionId: string | null;
    checksum: string;
    unchanged: boolean;
    manifest: WorkManifestV2;
};

/**
 * Content-addressed accept into the work artifact revision graph.
 * Same checksum as current → no new revision (may backfill snapshot).
 */
export async function acceptArtifactRevision(
    files: HarnessFileStore,
    input: AcceptArtifactInput,
): Promise<AcceptArtifactResult> {
    const path = input.path.replace(/\\/g, "/");
    const artifactId = artifactIdForPath(path);
    const checksum = await sha256Checksum(input.content);
    const revisionId = revisionIdFromChecksum(checksum);
    const manifest = await readWorkManifest(files);
    let artifact = manifest.artifacts.find((item) => item.id === artifactId);
    if (!artifact) {
        artifact = { id: artifactId, kind: input.kind || guessKind(path), currentRevisionId: null, revisions: [] };
        manifest.artifacts.push(artifact);
    }

    if (input.expectedRevisionId !== undefined) {
        const current = artifact.currentRevisionId;
        if ((current || null) !== (input.expectedRevisionId || null)) {
            throw new ArtifactRevisionConflictError(
                `ARTIFACT_REVISION_CONFLICT: expected ${input.expectedRevisionId || "null"}, current ${current || "null"}`,
            );
        }
    }

    const currentRev = artifact.revisions.find((item) => item.id === artifact.currentRevisionId);
    if (currentRev && currentRev.checksum === checksum) {
        if (!currentRev.snapshotPath) {
            const snapshotPath = revisionSnapshotPath(artifactId, currentRev.id, extForPath(path));
            await files.writeText(snapshotPath, input.content);
            currentRev.snapshotPath = snapshotPath;
            await writeWorkManifest(files, manifest);
        }
        return {
            artifactId,
            revisionId: currentRev.id,
            previousRevisionId: currentRev.parentRevisionId,
            checksum,
            unchanged: true,
            manifest,
        };
    }

    const accept = input.accept !== false;
    const createdAt = new Date().toISOString();
    const snapshotPath = revisionSnapshotPath(artifactId, revisionId, extForPath(path));
    await files.writeText(snapshotPath, input.content);
    if (accept) {
        await files.writeText(path, input.content);
    }

    const existing = artifact.revisions.find((item) => item.id === revisionId);
    if (existing) {
        existing.snapshotPath = snapshotPath;
        existing.checksum = checksum;
        existing.byteLength = TEXT_ENCODER.encode(input.content).byteLength;
        if (accept) promoteRevision(artifact, existing.id);
    } else {
        const revision: ArtifactRevision = {
            id: revisionId,
            parentRevisionId: artifact.currentRevisionId,
            path,
            snapshotPath,
            contentType: contentTypeForPath(path),
            status: accept ? "current" : "candidate",
            checksum,
            byteLength: TEXT_ENCODER.encode(input.content).byteLength,
            episodeId: input.episodeId,
            createdAt,
        };
        if (accept) {
            for (const item of artifact.revisions) {
                if (item.status === "current") item.status = "superseded";
            }
            artifact.currentRevisionId = revisionId;
        }
        artifact.revisions.push(revision);
    }

    await writeWorkManifest(files, manifest);
    return {
        artifactId,
        revisionId,
        previousRevisionId: currentRev?.id || null,
        checksum,
        unchanged: false,
        manifest,
    };
}

function promoteRevision(artifact: ArtifactManifest, revisionId: string) {
    for (const item of artifact.revisions) {
        if (item.id === revisionId) item.status = "current";
        else if (item.status === "current") item.status = "superseded";
    }
    artifact.currentRevisionId = revisionId;
}

export async function syncPathsIntoArtifacts(
    files: HarnessFileStore,
    paths: string[],
    options: { episodeId?: string } = {},
): Promise<{ revisionIds: string[]; primaryRevisionId?: string }> {
    const revisionIds: string[] = [];
    for (const path of paths) {
        if (!(await files.exists(path))) continue;
        if (path === LONGFORM.workManifest) continue;
        if (path.includes("/harness/revisions/")) continue;
        const content = await files.readText(path);
        const result = await acceptArtifactRevision(files, {
            path,
            content,
            episodeId: options.episodeId,
            accept: true,
        });
        revisionIds.push(result.revisionId);
    }
    return { revisionIds, primaryRevisionId: revisionIds[0] };
}

export async function adoptWorkRevision(
    files: HarnessFileStore,
    input: {
        artifactId?: string;
        path?: string;
        revisionId: string;
        expectedCurrentRevisionId?: string | null;
    },
): Promise<AcceptArtifactResult> {
    const manifest = await readWorkManifest(files);
    const artifact =
        (input.artifactId && manifest.artifacts.find((item) => item.id === input.artifactId)) ||
        (input.path && manifest.artifacts.find((item) => item.id === artifactIdForPath(input.path!))) ||
        null;
    if (!artifact) throw new Error("ARTIFACT_NOT_FOUND");

    if (input.expectedCurrentRevisionId !== undefined) {
        if ((artifact.currentRevisionId || null) !== (input.expectedCurrentRevisionId || null)) {
            throw new ArtifactRevisionConflictError("ARTIFACT_REVISION_CONFLICT");
        }
    }

    const revision = artifact.revisions.find((item) => item.id === input.revisionId);
    if (!revision) throw new Error("ARTIFACT_REVISION_NOT_FOUND");
    const snapshotPath = revision.snapshotPath;
    if (!snapshotPath || !(await files.exists(snapshotPath))) {
        throw new Error("ARTIFACT_SNAPSHOT_UNAVAILABLE");
    }
    const content = await files.readText(snapshotPath);
    const liveChecksum = await sha256Checksum(content);
    if (liveChecksum !== revision.checksum) {
        throw new Error("ARTIFACT_SNAPSHOT_CHECKSUM_MISMATCH");
    }

    await files.writeText(revision.path, content);
    const previous = artifact.currentRevisionId;
    promoteRevision(artifact, revision.id);
    await writeWorkManifest(files, manifest);
    return {
        artifactId: artifact.id,
        revisionId: revision.id,
        previousRevisionId: previous,
        checksum: revision.checksum,
        unchanged: previous === revision.id,
        manifest,
    };
}

export function listArtifactRevisions(
    manifest: WorkManifestV2,
    filter?: { artifactId?: string; path?: string },
): ArtifactManifest[] {
    if (filter?.artifactId) return manifest.artifacts.filter((item) => item.id === filter.artifactId);
    if (filter?.path) {
        const id = artifactIdForPath(filter.path);
        return manifest.artifacts.filter((item) => item.id === id || item.revisions.some((rev) => rev.path === filter.path));
    }
    return manifest.artifacts;
}

export function withArtifactRevisionMeta(result: ActionResult, revisionId?: string): ActionResult {
    if (!revisionId) return result;
    return { ...result, artifactRevision: revisionId };
}

function guessKind(path: string): string {
    if (path.startsWith("chapters/")) return "chapter";
    if (path.includes("/runtime/")) return "runtime";
    if (path.includes(".minimalist/")) return "ledger";
    return "file";
}

function extForPath(path: string): string {
    const base = path.split("/").pop() || "";
    const idx = base.lastIndexOf(".");
    if (idx <= 0) return "md";
    return base.slice(idx + 1).toLowerCase() || "md";
}

function contentTypeForPath(path: string): string {
    const ext = extForPath(path);
    if (ext === "json") return "application/json";
    if (ext === "md") return "text/markdown";
    return "text/plain";
}

/** Domain-owned paths that must not be rewritten via generic replace_work_artifact. */
export function isDomainOwnedPath(path: string): boolean {
    const normalized = path.replace(/\\/g, "/");
    if (normalized.startsWith("chapters/")) return true;
    if (normalized === LONGFORM.outline) return true;
    if (normalized === LONGFORM.currentState) return true;
    if (normalized === LONGFORM.hooks) return true;
    if (normalized === LONGFORM.summaries) return true;
    if (normalized === LONGFORM.writingRules) return true;
    if (normalized === LONGFORM.worldView) return true;
    if (normalized.startsWith(`${LONGFORM.volumesDir}/`)) return true;
    if (normalized.startsWith(`${LONGFORM.charactersDir}/`)) return true;
    return false;
}
