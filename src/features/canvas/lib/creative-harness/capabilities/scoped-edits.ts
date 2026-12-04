import { syncPathsIntoArtifacts } from "../artifact-revisions";
import { commitAtomicFileSet } from "../atomic-commit";
import type { ActionHandler, ActionResult } from "../contracts";
import { createCrewRun, runCrewJson } from "../crew/run-worker";
import { chapterPath, LONGFORM } from "../paths";
import {
    applySelectionReplacements,
    normalizeAuthorEditScope,
    type AuthorEditScope,
} from "../text-range-edits";

function fail(actionId: ActionResult["actionId"], error: string, extra?: Partial<ActionResult>): ActionResult {
    return { ok: false, capabilityId: "longform", actionId, persistedPaths: [], error, ...extra };
}

export const proposeAuthorEditScope: ActionHandler = async (env, args) => {
    const n = Number(args.chapterNumber);
    if (!n) return fail("propose_author_edit_scope", "chapterNumber required");
    const path = chapterPath(n);
    if (!(await env.files.exists(path))) return fail("propose_author_edit_scope", `Missing ${path}`);
    const content = await env.files.readText(path);
    const instruction = String(args.instruction || args.text || "").trim();
    if (!instruction) return fail("propose_author_edit_scope", "instruction required");

    const crew = createCrewRun();
    const parsed = await runCrewJson<{
        wholeDocument?: boolean;
        selections?: Array<{ startLine?: number; endLine?: number; text?: string }>;
        reason?: string;
    }>(
        env,
        crew,
        "reviser",
        [
            "任务：只输出作者改章范围 JSON，不要改正文。",
            "格式：{wholeDocument:boolean, selections:[{startLine,endLine,text}], reason}",
            "优先局部 selections；仅当必须全章重写时 wholeDocument=true。",
            "startLine/endLine 为 1-based 闭区间；text 必须与原文对应行完全一致。",
            `章号：${n}`,
            `作者要求：${instruction}`,
            "—— 正文（带行号）——",
            content
                .split("\n")
                .map((line, index) => `${index + 1}|${line}`)
                .join("\n")
                .slice(0, 14000),
        ].join("\n\n"),
    );

    try {
        const scope = normalizeAuthorEditScope(parsed || { wholeDocument: true, selections: [] }, content);
        return {
            ok: true,
            capabilityId: "longform",
            actionId: "propose_author_edit_scope",
            persistedPaths: [],
            meta: { chapterNumber: n, scope },
            observations: [scope.wholeDocument ? "Scope: whole document" : `Scope: ${scope.selections.length} selection(s)`],
        };
    } catch (error) {
        return fail("propose_author_edit_scope", error instanceof Error ? error.message : String(error));
    }
};

export const applyAuthorEditScopes: ActionHandler = async (env, args) => {
    const n = Number(args.chapterNumber);
    if (!n) return fail("apply_author_edit_scopes", "chapterNumber required");
    const path = chapterPath(n);
    if (!(await env.files.exists(path))) return fail("apply_author_edit_scopes", `Missing ${path}`);
    const prev = await env.files.readText(path);

    let scope: AuthorEditScope;
    try {
        scope = normalizeAuthorEditScope(args.scope || args, prev);
    } catch (error) {
        return fail("apply_author_edit_scopes", error instanceof Error ? error.message : String(error));
    }

    const snap = `${LONGFORM.runtimeDir}/chapter-${String(n).padStart(2, "0")}.prev.md`;
    let next = prev;

    if (scope.wholeDocument) {
        const content = String(args.content || args.text || "").trim();
        if (!content) return fail("apply_author_edit_scopes", "wholeDocument requires content");
        next = content.endsWith("\n") ? content : `${content}\n`;
    } else {
        const replacements =
            (args.replacements && typeof args.replacements === "object"
                ? (args.replacements as Record<string, string>)
                : null) ||
            Object.fromEntries(
                Object.entries(args)
                    .filter(([key]) => key.startsWith("selection_"))
                    .map(([key, value]) => [key, String(value ?? "")]),
            );
        try {
            next = applySelectionReplacements(prev, scope.selections, replacements);
            if (!next.endsWith("\n")) next = `${next}\n`;
        } catch (error) {
            return fail("apply_author_edit_scopes", error instanceof Error ? error.message : String(error));
        }
    }

    const commit = await commitAtomicFileSet(env.files, [
        { path: snap, content: prev },
        { path, content: next },
    ]);
    if (!commit.ok) return fail("apply_author_edit_scopes", commit.error || "commit failed");

    let artifactRevision: string | undefined;
    try {
        const synced = await syncPathsIntoArtifacts(env.files, commit.written);
        artifactRevision = synced.primaryRevisionId;
    } catch {
        // optional
    }

    return {
        ok: true,
        capabilityId: "longform",
        actionId: "apply_author_edit_scopes",
        profileId: "longform-novel",
        persistedPaths: commit.written,
        artifactRevision,
        meta: {
            chapterNumber: n,
            wholeDocument: scope.wholeDocument,
            selectionCount: scope.selections.length,
        },
        observations: [
            scope.wholeDocument
                ? "Applied whole-document author edit."
                : `Applied ${scope.selections.length} scoped selection replacement(s).`,
        ],
    };
};
