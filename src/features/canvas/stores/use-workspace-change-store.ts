import { create } from "zustand";

export type WorkspaceChangeKind = "added" | "modified" | "deleted";

export type WorkspaceChangeFile = {
    path: string;
    kind: WorkspaceChangeKind;
    additions?: number;
    deletions?: number;
    at: number;
};

type WorkspaceChangeStore = {
    projectId: string;
    files: WorkspaceChangeFile[];
    bindProject: (projectId: string) => void;
    recordPersistedPaths: (paths: string[], kind?: WorkspaceChangeKind) => void;
    setFiles: (files: WorkspaceChangeFile[]) => void;
    clear: () => void;
    removePaths: (paths: string[]) => void;
};

export const useWorkspaceChangeStore = create<WorkspaceChangeStore>((set, get) => ({
    projectId: "",
    files: [],
    bindProject: (projectId) => {
        if (get().projectId === projectId) return;
        set({ projectId, files: [] });
    },
    recordPersistedPaths: (paths, kind = "modified") => {
        const cleaned = [
            ...new Set(
                paths
                    .map((path) => path.replace(/^\/+/, "").replace(/\\/g, "/").trim())
                    .filter((path) => path && !path.endsWith("/")),
            ),
        ];
        if (!cleaned.length) return;
        const at = Date.now();
        set((state) => {
            const map = new Map(state.files.map((file) => [file.path, file]));
            for (const path of cleaned) {
                const prev = map.get(path);
                map.set(path, {
                    path,
                    kind: prev?.kind === "added" ? "added" : kind,
                    additions: prev?.additions,
                    deletions: prev?.deletions,
                    at,
                });
            }
            return {
                files: [...map.values()].sort((a, b) => b.at - a.at || a.path.localeCompare(b.path)),
            };
        });
    },
    setFiles: (files) => set({ files: [...files].sort((a, b) => b.at - a.at || a.path.localeCompare(b.path)) }),
    clear: () => set({ files: [] }),
    removePaths: (paths) => {
        const drop = new Set(paths);
        set((state) => ({ files: state.files.filter((file) => !drop.has(file.path)) }));
    },
}));
