import {
    listWorkspaceChildren,
    readWorkspaceBytes,
    readWorkspaceTextFile,
    writeWorkspaceBytes,
    writeWorkspaceTextFile,
} from "@canvas/lib/project-workspace-fs";

import type { HarnessFileStore } from "./contracts";

export function createTauriHarnessFileStore(projectId: string): HarnessFileStore {
    return {
        async readText(relativePath) {
            return readWorkspaceTextFile(projectId, relativePath);
        },
        async writeText(relativePath, content) {
            await writeWorkspaceTextFile(projectId, relativePath, content);
        },
        async writeBytes(relativePath, bytes) {
            await writeWorkspaceBytes(projectId, relativePath, bytes);
        },
        async readBytes(relativePath) {
            return readWorkspaceBytes(projectId, relativePath);
        },
        async exists(relativePath) {
            try {
                await readWorkspaceTextFile(projectId, relativePath);
                return true;
            } catch {
                const parts = relativePath.split("/").filter(Boolean);
                if (parts.length <= 1) {
                    const listing = await listWorkspaceChildren(projectId, "");
                    return listing.files.includes(relativePath) || listing.directories.includes(relativePath);
                }
                const parent = parts.slice(0, -1).join("/");
                const name = parts[parts.length - 1];
                try {
                    const listing = await listWorkspaceChildren(projectId, parent);
                    return listing.files.some((f) => f.endsWith(name)) || listing.directories.some((d) => d.endsWith(name));
                } catch {
                    return false;
                }
            }
        },
        async list(relativeDir = "") {
            return listWorkspaceChildren(projectId, relativeDir);
        },
    };
}

/** In-memory store for unit tests. */
export function createMemoryHarnessFileStore(seed: Record<string, string> = {}): HarnessFileStore {
    const map = new Map<string, string>(Object.entries(seed));
    const bin = new Map<string, Uint8Array>();
    return {
        async readText(relativePath) {
            if (!map.has(relativePath)) throw new Error(`ENOENT ${relativePath}`);
            return map.get(relativePath)!;
        },
        async writeText(relativePath, content) {
            map.set(relativePath, content);
        },
        async writeBytes(relativePath, bytes) {
            bin.set(relativePath, bytes);
            map.set(relativePath, `[binary ${bytes.byteLength} bytes]`);
        },
        async readBytes(relativePath) {
            if (bin.has(relativePath)) return bin.get(relativePath)!;
            throw new Error(`ENOENT ${relativePath}`);
        },
        async exists(relativePath) {
            return map.has(relativePath) || bin.has(relativePath);
        },
        async list(relativeDir = "") {
            const prefix = relativeDir ? relativeDir.replace(/\/+$/, "") + "/" : "";
            const files: string[] = [];
            const directories = new Set<string>();
            for (const key of [...map.keys(), ...bin.keys()]) {
                if (prefix && !key.startsWith(prefix)) continue;
                const rest = prefix ? key.slice(prefix.length) : key;
                const parts = rest.split("/");
                if (parts.length === 1) files.push(prefix ? `${relativeDir}/${parts[0]}`.replace(/^\//, "") : parts[0]);
                else if (parts[0]) directories.add(prefix ? `${relativeDir}/${parts[0]}`.replace(/^\//, "") : parts[0]);
            }
            return { files: [...new Set(files)].map((f) => f.replace(/\\/g, "/")), directories: [...directories] };
        },
    };
}
