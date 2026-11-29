import { canvasWorkspaceDir, isTauri } from "@canvas/services/fs-store";

export type WorkspaceListing = {
    files: string[];
    directories: string[];
};

async function joinPath(...parts: string[]) {
    const { join } = await import("@tauri-apps/api/path");
    return join(...parts);
}

async function classifyEntry(
    absolutePath: string,
    entry: { name: string; isDirectory?: boolean; isFile?: boolean },
): Promise<"file" | "directory" | "skip"> {
    if (entry.isDirectory === true) return "directory";
    if (entry.isFile === true) return "file";
    try {
        const { stat } = await import("@tauri-apps/plugin-fs");
        const info = await stat(absolutePath);
        if (info.isDirectory) return "directory";
        if (info.isFile) return "file";
    } catch {
        // ignore
    }
    return "skip";
}

/** List immediate children of a workspace-relative directory (lazy tree). */
export async function listWorkspaceChildren(projectId: string, relativeDir = ""): Promise<WorkspaceListing> {
    if (!isTauri()) return { files: [], directories: [] };
    const root = await canvasWorkspaceDir(projectId);
    const dir = relativeDir ? await joinPath(root, ...relativeDir.split("/").filter(Boolean)) : root;
    const { readDir } = await import("@tauri-apps/plugin-fs");
    const entries = await readDir(dir);
    const files: string[] = [];
    const directories: string[] = [];

    for (const entry of entries) {
        const name = entry.name;
        // Hide VCS / OS noise from the editor tree by default.
        if (!name || name === ".DS_Store" || name === ".git") continue;
        const relative = relativeDir ? `${relativeDir.replace(/\/+$/, "")}/${name}` : name;
        const absolute = await joinPath(dir, name);
        const kind = await classifyEntry(absolute, entry);
        if (kind === "directory") directories.push(relative.replace(/\\/g, "/"));
        else if (kind === "file") files.push(relative.replace(/\\/g, "/"));
    }

    files.sort((a, b) => a.localeCompare(b));
    directories.sort((a, b) => a.localeCompare(b));
    return { files, directories };
}

export async function readWorkspaceTextFile(projectId: string, relativePath: string): Promise<string> {
    if (!isTauri()) throw new Error("Desktop only");
    const root = await canvasWorkspaceDir(projectId);
    const path = await joinPath(root, ...relativePath.split("/").filter(Boolean));
    const { readTextFile } = await import("@tauri-apps/plugin-fs");
    return readTextFile(path);
}

export async function writeWorkspaceTextFile(projectId: string, relativePath: string, content: string): Promise<void> {
    if (!isTauri()) throw new Error("Desktop only");
    const root = await canvasWorkspaceDir(projectId);
    const parts = relativePath.split("/").filter(Boolean);
    if (parts.length > 1) {
        const { mkdir } = await import("@tauri-apps/plugin-fs");
        await mkdir(await joinPath(root, ...parts.slice(0, -1)), { recursive: true });
    }
    const path = await joinPath(root, ...parts);
    const { writeTextFile } = await import("@tauri-apps/plugin-fs");
    await writeTextFile(path, content);
}

/** Create an empty text file (parents created as needed). */
export async function createWorkspaceFile(projectId: string, relativePath: string): Promise<void> {
    await writeWorkspaceTextFile(projectId, relativePath, "");
}

/** Create a directory (recursive). */
export async function createWorkspaceDirectory(projectId: string, relativePath: string): Promise<void> {
    if (!isTauri()) throw new Error("Desktop only");
    const root = await canvasWorkspaceDir(projectId);
    const parts = relativePath.split("/").filter(Boolean);
    const { mkdir } = await import("@tauri-apps/plugin-fs");
    await mkdir(await joinPath(root, ...parts), { recursive: true });
}

export function buildWorkspaceChildRelativePath(parentRelative: string, name: string, fallbackName: string) {
    const leaf = name.trim() || fallbackName;
    const parent = parentRelative.replace(/\/+$/, "");
    return parent ? `${parent}/${leaf}` : leaf;
}

export async function readWorkspaceBytes(projectId: string, relativePath: string): Promise<Uint8Array> {
    if (!isTauri()) throw new Error("Desktop only");
    const root = await canvasWorkspaceDir(projectId);
    const path = await joinPath(root, ...relativePath.split("/").filter(Boolean));
    const { readFile } = await import("@tauri-apps/plugin-fs");
    return readFile(path);
}

export async function writeWorkspaceBytes(projectId: string, relativePath: string, bytes: Uint8Array): Promise<void> {
    if (!isTauri()) throw new Error("Desktop only");
    const root = await canvasWorkspaceDir(projectId);
    const parts = relativePath.split("/").filter(Boolean);
    if (parts.length > 1) {
        const { mkdir } = await import("@tauri-apps/plugin-fs");
        await mkdir(await joinPath(root, ...parts.slice(0, -1)), { recursive: true });
    }
    const path = await joinPath(root, ...parts);
    const { writeFile } = await import("@tauri-apps/plugin-fs");
    await writeFile(path, bytes);
}

export async function resolveWorkspaceAbsolutePath(projectId: string, relativePath = ""): Promise<string> {
    const root = await canvasWorkspaceDir(projectId);
    if (!relativePath) return root;
    return joinPath(root, ...relativePath.split("/").filter(Boolean));
}
