/** Staged rewrite workspace: validate → preview → atomic commit to canon. */

import { commitAtomicFileSet } from "./atomic-commit";
import type { HarnessEnvironment } from "./contracts";
import { chapterPath, LONGFORM } from "./paths";
import { runtimeChapterPad } from "./chapter-runtime";

export type RewriteWorkspaceMeta = {
    version: 1;
    chapterNumber: number;
    mode: string;
    instruction?: string;
    stagedAt: string;
    sourcePath: string;
    workspacePath: string;
    prevPath: string;
    status: "staged" | "committed" | "discarded";
};

export function rewriteWorkspacePaths(chapterNumber: number) {
    const pad = runtimeChapterPad(chapterNumber);
    return {
        workspace: `${LONGFORM.runtimeDir}/chapter-${pad}.workspace.md`,
        prev: `${LONGFORM.runtimeDir}/chapter-${pad}.prev.md`,
        meta: `${LONGFORM.runtimeDir}/chapter-${pad}.workspace.json`,
        diff: `${LONGFORM.runtimeDir}/chapter-${pad}.diff.md`,
        chapter: chapterPath(chapterNumber),
    };
}

/** Simple line-oriented unified diff for Studio preview (not a full patch tool). */
export function buildUnifiedDiff(before: string, after: string, label = "chapter"): string {
    const a = before.replace(/\r\n/g, "\n").split("\n");
    const b = after.replace(/\r\n/g, "\n").split("\n");
    const lines = [`--- a/${label}`, `+++ b/${label}`, `@@ preview @@`];
    const max = Math.max(a.length, b.length);
    for (let i = 0; i < max; i++) {
        const left = a[i];
        const right = b[i];
        if (left === right) {
            if (left != null) lines.push(` ${left}`);
            continue;
        }
        if (left != null) lines.push(`-${left}`);
        if (right != null) lines.push(`+${right}`);
    }
    return `${lines.join("\n")}\n`;
}

export async function stageRewriteWorkspace(
    files: HarnessEnvironment["files"],
    opts: { chapterNumber: number; nextBody: string; mode: string; instruction?: string; prevBody?: string },
): Promise<{ paths: string[]; meta: RewriteWorkspaceMeta }> {
    const paths = rewriteWorkspacePaths(opts.chapterNumber);
    const prev = opts.prevBody ?? ((await files.exists(paths.chapter)) ? await files.readText(paths.chapter) : "");
    const next = opts.nextBody.endsWith("\n") ? opts.nextBody : `${opts.nextBody}\n`;
    const meta: RewriteWorkspaceMeta = {
        version: 1,
        chapterNumber: opts.chapterNumber,
        mode: opts.mode,
        instruction: opts.instruction,
        stagedAt: new Date().toISOString(),
        sourcePath: paths.chapter,
        workspacePath: paths.workspace,
        prevPath: paths.prev,
        status: "staged",
    };
    const commit = await commitAtomicFileSet(files, [
        { path: paths.prev, content: prev.endsWith("\n") ? prev : `${prev}\n` },
        { path: paths.workspace, content: next },
        { path: paths.meta, content: JSON.stringify(meta, null, 2) },
        { path: paths.diff, content: buildUnifiedDiff(prev, next, paths.chapter) },
    ]);
    if (!commit.ok) throw new Error(commit.error || "stage rewrite failed");
    return { paths: commit.written, meta };
}

export async function readRewriteWorkspace(
    files: HarnessEnvironment["files"],
    chapterNumber: number,
): Promise<{ meta: RewriteWorkspaceMeta; before: string; after: string; diff: string } | null> {
    const paths = rewriteWorkspacePaths(chapterNumber);
    if (!(await files.exists(paths.meta)) || !(await files.exists(paths.workspace))) return null;
    try {
        const meta = JSON.parse(await files.readText(paths.meta)) as RewriteWorkspaceMeta;
        if (meta.status !== "staged") return null;
        const before = (await files.exists(paths.prev)) ? await files.readText(paths.prev) : await files.readText(paths.chapter);
        const after = await files.readText(paths.workspace);
        const diff = (await files.exists(paths.diff)) ? await files.readText(paths.diff) : buildUnifiedDiff(before, after, paths.chapter);
        return { meta, before, after, diff };
    } catch {
        return null;
    }
}

export async function commitRewriteWorkspace(
    files: HarnessEnvironment["files"],
    chapterNumber: number,
): Promise<{ ok: true; written: string[] } | { ok: false; error: string }> {
    const staged = await readRewriteWorkspace(files, chapterNumber);
    if (!staged) return { ok: false, error: `no staged rewrite for chapter ${chapterNumber}` };
    const paths = rewriteWorkspacePaths(chapterNumber);
    const meta: RewriteWorkspaceMeta = { ...staged.meta, status: "committed", stagedAt: staged.meta.stagedAt };
    const commit = await commitAtomicFileSet(files, [
        { path: paths.chapter, content: staged.after.endsWith("\n") ? staged.after : `${staged.after}\n` },
        { path: paths.meta, content: JSON.stringify(meta, null, 2) },
    ]);
    if (!commit.ok) return { ok: false, error: commit.error || "commit failed" };
    return { ok: true, written: commit.written };
}

export async function discardRewriteWorkspace(
    files: HarnessEnvironment["files"],
    chapterNumber: number,
): Promise<{ ok: true; written: string[] } | { ok: false; error: string }> {
    const paths = rewriteWorkspacePaths(chapterNumber);
    if (!(await files.exists(paths.meta))) return { ok: false, error: "nothing to discard" };
    let meta: RewriteWorkspaceMeta;
    try {
        meta = JSON.parse(await files.readText(paths.meta)) as RewriteWorkspaceMeta;
    } catch {
        return { ok: false, error: "corrupt workspace meta" };
    }
    meta = { ...meta, status: "discarded" };
    await files.writeText(paths.meta, JSON.stringify(meta, null, 2));
    if (await files.exists(paths.workspace)) {
        await files.writeText(paths.workspace, "");
    }
    return { ok: true, written: [paths.meta, paths.workspace] };
}
