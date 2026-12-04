import { create } from "zustand";

export type ProjectWorkspaceMode = "canvas" | "editor";

const STORAGE_PREFIX = "minimalist-canvas:project-workspace-mode:";

function readMode(projectId: string): ProjectWorkspaceMode {
    if (!projectId || typeof window === "undefined") return "canvas";
    try {
        const value = window.localStorage.getItem(`${STORAGE_PREFIX}${projectId}`);
        return value === "editor" ? "editor" : "canvas";
    } catch {
        return "canvas";
    }
}

function writeMode(projectId: string, mode: ProjectWorkspaceMode) {
    if (!projectId || typeof window === "undefined") return;
    try {
        window.localStorage.setItem(`${STORAGE_PREFIX}${projectId}`, mode);
    } catch {
        // ignore quota / private mode
    }
}

type ProjectWorkspaceModeStore = {
    projectId: string;
    mode: ProjectWorkspaceMode;
    /** Relative workspace path waiting to open in the editor preview. */
    pendingOpenPath: string | null;
    /** Bumped to ask the file tree to expand root and take focus. */
    treeFocusNonce: number;
    /** Bind mode to the open project (loads persisted preference). */
    bindProject: (projectId: string) => void;
    setMode: (mode: ProjectWorkspaceMode) => void;
    openWorkspaceFile: (relativePath: string) => void;
    consumePendingOpenPath: () => string | null;
    requestFileTreeFocus: () => void;
};

export const useProjectWorkspaceModeStore = create<ProjectWorkspaceModeStore>((set, get) => ({
    projectId: "",
    mode: "canvas",
    pendingOpenPath: null,
    treeFocusNonce: 0,
    bindProject: (projectId) => {
        if (!projectId) {
            set({ projectId: "", mode: "canvas", pendingOpenPath: null });
            return;
        }
        if (get().projectId === projectId) return;
        set({ projectId, mode: readMode(projectId), pendingOpenPath: null });
    },
    setMode: (mode) => {
        const { projectId } = get();
        writeMode(projectId, mode);
        set({ mode });
    },
    openWorkspaceFile: (relativePath) => {
        const path = relativePath.replace(/^\/+/, "").trim();
        if (!path) return;
        const { projectId } = get();
        writeMode(projectId, "editor");
        set({ mode: "editor", pendingOpenPath: path });
    },
    consumePendingOpenPath: () => {
        const path = get().pendingOpenPath;
        if (!path) return null;
        set({ pendingOpenPath: null });
        return path;
    },
    requestFileTreeFocus: () => set((state) => ({ treeFocusNonce: state.treeFocusNonce + 1 })),
}));
