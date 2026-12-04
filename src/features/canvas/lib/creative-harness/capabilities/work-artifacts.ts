import {
    adoptWorkRevision,
    ArtifactRevisionConflictError,
    acceptArtifactRevision,
    isDomainOwnedPath,
    listArtifactRevisions,
    readWorkManifest,
} from "../artifact-revisions";
import type { ActionHandler, ActionResult } from "../contracts";

function fail(actionId: ActionResult["actionId"], error: string, extra?: Partial<ActionResult>): ActionResult {
    return {
        ok: false,
        capabilityId: "workspace",
        actionId,
        persistedPaths: [],
        error,
        ...extra,
    };
}

function ok(actionId: ActionResult["actionId"], paths: string[], extra?: Partial<ActionResult>): ActionResult {
    return {
        ok: true,
        capabilityId: "workspace",
        actionId,
        persistedPaths: paths,
        ...extra,
    };
}

export const listArtifactRevisionsAction: ActionHandler = async (env, args) => {
    const manifest = await readWorkManifest(env.files);
    const artifacts = listArtifactRevisions(manifest, {
        artifactId: typeof args.artifactId === "string" ? args.artifactId : undefined,
        path: typeof args.path === "string" ? args.path : undefined,
    });
    return ok("list_artifact_revisions", [".minimalist/harness/work.json"], {
        meta: {
            version: manifest.version,
            artifactCount: artifacts.length,
            artifacts: artifacts.map((item) => ({
                id: item.id,
                kind: item.kind,
                currentRevisionId: item.currentRevisionId,
                revisions: item.revisions.map((rev) => ({
                    id: rev.id,
                    parentRevisionId: rev.parentRevisionId,
                    path: rev.path,
                    status: rev.status,
                    checksum: rev.checksum,
                    byteLength: rev.byteLength,
                    createdAt: rev.createdAt,
                })),
            })),
        },
    });
};

export const replaceWorkArtifact: ActionHandler = async (env, args) => {
    const path = String(args.path || "").replace(/\\/g, "/");
    const content = String(args.content ?? args.text ?? "");
    if (!path) return fail("replace_work_artifact", "path required");
    if (!content && content !== "") return fail("replace_work_artifact", "content required");
    if (isDomainOwnedPath(path)) {
        return fail(
            "replace_work_artifact",
            "ARTIFACT_DOMAIN_ACTION_REQUIRED: use longform chapter/truth actions for this path",
            { meta: { path } },
        );
    }
    try {
        const expected =
            args.expectedRevisionId === null
                ? null
                : typeof args.expectedRevisionId === "string"
                  ? args.expectedRevisionId
                  : undefined;
        await env.files.writeText(path, content);
        const accepted = await acceptArtifactRevision(env.files, {
            path,
            content,
            expectedRevisionId: expected,
            accept: true,
            kind: typeof args.kind === "string" ? args.kind : undefined,
        });
        return ok("replace_work_artifact", [path, ".minimalist/harness/work.json", accepted.manifest.artifacts.find((a) => a.id === accepted.artifactId)?.revisions.find((r) => r.id === accepted.revisionId)?.snapshotPath || ""].filter(Boolean), {
            artifactRevision: accepted.revisionId,
            meta: {
                artifactId: accepted.artifactId,
                revisionId: accepted.revisionId,
                previousRevisionId: accepted.previousRevisionId,
                checksum: accepted.checksum,
                unchanged: accepted.unchanged,
            },
        });
    } catch (error) {
        if (error instanceof ArtifactRevisionConflictError) {
            return fail("replace_work_artifact", error.message, { meta: { conflict: true } });
        }
        return fail("replace_work_artifact", error instanceof Error ? error.message : String(error));
    }
};

export const adoptWorkRevisionAction: ActionHandler = async (env, args) => {
    const revisionId = String(args.revisionId || "").trim();
    if (!revisionId) return fail("adopt_work_revision", "revisionId required");
    try {
        const expected =
            args.expectedCurrentRevisionId === null
                ? null
                : typeof args.expectedCurrentRevisionId === "string"
                  ? args.expectedCurrentRevisionId
                  : undefined;
        const adopted = await adoptWorkRevision(env.files, {
            artifactId: typeof args.artifactId === "string" ? args.artifactId : undefined,
            path: typeof args.path === "string" ? args.path : undefined,
            revisionId,
            expectedCurrentRevisionId: expected,
        });
        const artifact = adopted.manifest.artifacts.find((item) => item.id === adopted.artifactId);
        const path = artifact?.revisions.find((rev) => rev.id === adopted.revisionId)?.path || "";
        return ok("adopt_work_revision", [path, ".minimalist/harness/work.json"].filter(Boolean), {
            artifactRevision: adopted.revisionId,
            meta: {
                artifactId: adopted.artifactId,
                revisionId: adopted.revisionId,
                previousRevisionId: adopted.previousRevisionId,
                checksum: adopted.checksum,
            },
            observations: [`Adopted ${adopted.revisionId} as current for ${adopted.artifactId}.`],
        });
    } catch (error) {
        if (error instanceof ArtifactRevisionConflictError) {
            return fail("adopt_work_revision", error.message, { meta: { conflict: true } });
        }
        return fail("adopt_work_revision", error instanceof Error ? error.message : String(error));
    }
};
