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
    /** Bind mode to the open project (loads persisted preference). */
    bindProject: (projectId: string) => void;
    setMode: (mode: ProjectWorkspaceMode) => void;
};

export const useProjectWorkspaceModeStore = create<ProjectWorkspaceModeStore>((set, get) => ({
    projectId: "",
    mode: "canvas",
    bindProject: (projectId) => {
        if (!projectId) {
            set({ projectId: "", mode: "canvas" });
            return;
        }
        if (get().projectId === projectId) return;
        set({ projectId, mode: readMode(projectId) });
    },
    setMode: (mode) => {
        const { projectId } = get();
        writeMode(projectId, mode);
        set({ mode });
    },
}));
