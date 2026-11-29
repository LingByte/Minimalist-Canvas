import { canvasWorkspaceDir, isTauri } from "@canvas/services/fs-store";
import type { WorkspaceChangeFile, WorkspaceChangeKind } from "@canvas/stores/use-workspace-change-store";

async function runGit(projectId: string, args: string[]) {
    if (!isTauri()) throw new Error("Desktop only");
    const cwd = await canvasWorkspaceDir(projectId);
    const { Command } = await import("@tauri-apps/plugin-shell");
    return Command.create("git", args, { cwd }).execute();
}

function kindFromStatus(code: string): WorkspaceChangeKind {
    const normalized = code.replace(/\s/g, "");
    if (normalized === "??" || normalized.includes("A")) return "added";
    if (normalized.includes("D")) return "deleted";
    return "modified";
}

function isDirectoryPath(path: string) {
    return path.endsWith("/") || path.endsWith("\\");
}

function parsePorcelainPath(raw: string) {
    let path = raw.trim();
    if (path.includes(" -> ")) path = path.split(" -> ").pop() || path;
    path = path.replace(/^"|"$/g, "");
    return path.replace(/\\/g, "/");
}

async function readNumstatMap(projectId: string, args: string[]) {
    const result = await runGit(projectId, args);
    const map = new Map<string, { additions: number; deletions: number }>();
    if (result.code !== 0) return map;
    for (const line of (result.stdout || "").split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const parts = trimmed.split("\t");
        if (parts.length < 3) continue;
        const additions = parts[0] === "-" ? 0 : Number(parts[0]) || 0;
        const deletions = parts[1] === "-" ? 0 : Number(parts[1]) || 0;
        let path = parts[2] || "";
        if (path.includes(" => ")) {
            const match = path.match(/=>\s*([^}]+)/) || path.match(/=>\s*(.+)$/);
            path = (match?.[1] || path).trim();
        }
        path = path.replace(/\\/g, "/");
        if (!path || isDirectoryPath(path)) continue;
        map.set(path, { additions, deletions });
    }
    return map;
}

async function countFileLines(projectId: string, relativePath: string): Promise<number> {
    try {
        const root = await canvasWorkspaceDir(projectId);
        const { join } = await import("@tauri-apps/api/path");
        const { readTextFile } = await import("@tauri-apps/plugin-fs");
        const absolute = await join(root, ...relativePath.split("/").filter(Boolean));
        const text = await readTextFile(absolute);
        if (!text) return 0;
        return text.split(/\r?\n/).length;
    } catch {
        return 0;
    }
}

/** Porcelain status → file-only change rows with +/- line stats. */
export async function listWorkspaceGitChanges(projectId: string): Promise<WorkspaceChangeFile[]> {
    if (!isTauri()) return [];
    try {
        // -uall expands untracked directories into real file paths (no trailing `/` folders).
        const result = await runGit(projectId, ["status", "--porcelain", "-uall"]);
        if (result.code !== 0) return [];
        const at = Date.now();
        const rows: Array<{ path: string; kind: WorkspaceChangeKind }> = [];
        for (const line of (result.stdout || "").split("\n")) {
            const raw = line.trimEnd();
            if (!raw) continue;
            const code = raw.slice(0, 2);
            const path = parsePorcelainPath(raw.slice(3));
            if (!path || isDirectoryPath(path)) continue;
            rows.push({ path, kind: kindFromStatus(code) });
        }

        const [unstaged, staged] = await Promise.all([
            readNumstatMap(projectId, ["diff", "--numstat", "HEAD"]),
            readNumstatMap(projectId, ["diff", "--numstat", "--cached"]),
        ]);

        const files: WorkspaceChangeFile[] = [];
        for (const row of rows) {
            const stats = unstaged.get(row.path) || staged.get(row.path);
            let additions = stats?.additions;
            let deletions = stats?.deletions;
            if (row.kind === "added" && additions == null) {
                additions = await countFileLines(projectId, row.path);
                deletions = 0;
            }
            if (row.kind === "deleted" && deletions == null) {
                additions = 0;
                deletions = deletions ?? 0;
            }
            files.push({
                path: row.path,
                kind: row.kind,
                additions,
                deletions,
                at,
            });
        }
        return files.sort((a, b) => a.path.localeCompare(b.path));
    } catch {
        return [];
    }
}

/** Restore tracked files and drop untracked ones from the change set. */
export async function undoWorkspaceGitChanges(projectId: string, paths: string[]): Promise<{ ok: boolean; error?: string }> {
    const onlyFiles = paths.filter((path) => path && !isDirectoryPath(path));
    if (!onlyFiles.length) return { ok: true };
    if (!isTauri()) return { ok: false, error: "Desktop only" };
    try {
        const status = await listWorkspaceGitChanges(projectId);
        const byPath = new Map(status.map((file) => [file.path, file]));
        const tracked: string[] = [];
        const untracked: string[] = [];
        for (const path of onlyFiles) {
            const row = byPath.get(path);
            if (!row || row.kind === "added") untracked.push(path);
            else tracked.push(path);
        }
        if (tracked.length) {
            const checkout = await runGit(projectId, ["checkout", "--", ...tracked]);
            if (checkout.code !== 0) {
                return { ok: false, error: checkout.stderr || checkout.stdout || "git checkout failed" };
            }
        }
        if (untracked.length) {
            const clean = await runGit(projectId, ["clean", "-f", "--", ...untracked]);
            if (clean.code !== 0) {
                return { ok: false, error: clean.stderr || clean.stdout || "git clean failed" };
            }
        }
        return { ok: true };
    } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
}
