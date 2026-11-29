import { create } from "zustand";
import { persist, type PersistStorage, type StorageValue } from "zustand/middleware";

import { nanoid } from "nanoid";
import i18n from "@canvas/i18n";
import { localForageStorage } from "@canvas/lib/localforage-storage";
import { removeCanvasWorkspace } from "@canvas/services/fs-store";
import type { CanvasBackgroundMode } from "@canvas/lib/canvas-theme";
import type { ProjectKind } from "@canvas/lib/project-scaffold";
import type { CanvasAssistantSession, CanvasConnection, CanvasNodeData, ViewportTransform } from "@canvas/types/canvas";
import type { DirectorScene } from "@canvas/types/director";

export type CanvasProject = {
    id: string;
    title: string;
    /** novel = CinyuVerse-like writing workspace; video = storyboard / media workspace */
    kind?: ProjectKind;
    createdAt: string;
    updatedAt: string;
    /** Last successful cloud backup time (ISO). Local edits do not bump it and it is excluded from sync dirty checks. */
    cloudSyncedAt?: string;
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    chatSessions: CanvasAssistantSession[];
    activeChatId: string | null;
    backgroundMode: CanvasBackgroundMode;
    showImageInfo: boolean;
    viewport: ViewportTransform;
    directorScenes?: DirectorScene[];
};

type CanvasStore = {
    hydrated: boolean;
    /** Desktop treats local persist as ready; cloud backup still runs in the background. */
    cloudSynced: boolean;
    projects: CanvasProject[];
    createProject: (title?: string, options?: { kind?: ProjectKind }) => string;
    importProject: (project: Partial<CanvasProject>) => string;
    openProject: (id: string) => CanvasProject | null;
    renameProject: (id: string, title: string) => void;
    deleteProjects: (ids: string[]) => void;
    replaceProjects: (projects: CanvasProject[]) => void;
    markCloudSynced: () => void;
    updateProject: (id: string, patch: Partial<Pick<CanvasProject, "nodes" | "connections" | "chatSessions" | "activeChatId" | "backgroundMode" | "showImageInfo" | "viewport" | "directorScenes">>) => void;
    /** Record the last successful cloud sync without bumping updatedAt. */
    markProjectCloudSynced: (id: string, syncedAt: string) => void;
    /** Insert or replace a project keeping its id — used when pulling a cloud copy. */
    restoreProject: (project: CanvasProject) => void;
};

const initialViewport: ViewportTransform = { x: 0, y: 0, k: 1 };
const CANVAS_STORE_KEY = "minimalist-canvas:canvas_store";
type PersistedCanvasState = Pick<CanvasStore, "projects">;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let queuedPersistState: PersistedCanvasState | null = null;

const canvasStorage: PersistStorage<CanvasStore> = {
    getItem: async (name) => {
        const value = await localForageStorage.getItem(name);
        if (!value) return null;
        const parsed = JSON.parse(value) as StorageValue<CanvasStore>;
        queuedPersistState = parsed.state as PersistedCanvasState;
        return parsed;
    },
    setItem: (name, value) => {
        const nextState = value.state as PersistedCanvasState;
        if (queuedPersistState && queuedPersistState.projects === nextState.projects) return;
        queuedPersistState = nextState;
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
            saveTimer = null;
            void localForageStorage.setItem(name, JSON.stringify(value));
        }, 400);
    },
    removeItem: (name) => localForageStorage.removeItem(name),
};

export const useCanvasStore = create<CanvasStore>()(
    persist(
        (set, get) => ({
            hydrated: false,
            cloudSynced: true,
            projects: [],
            createProject: (title = i18n.t("canvas.project.untitled"), options) => {
                const now = new Date().toISOString();
                const id = nanoid();
                const project: CanvasProject = {
                    id,
                    title,
                    kind: options?.kind || "novel",
                    createdAt: now,
                    updatedAt: now,
                    nodes: [],
                    connections: [],
                    chatSessions: [],
                    activeChatId: null,
                    backgroundMode: "lines",
                    showImageInfo: false,
                    viewport: initialViewport,
                    directorScenes: [],
                };
                set((state) => ({ projects: [project, ...state.projects] }));
                return id;
            },
            importProject: (source) => {
                const now = new Date().toISOString();
                const project: CanvasProject = {
                    id: nanoid(),
                    title: source.title || i18n.t("canvas.project.imported"),
                    kind: source.kind === "video" ? "video" : source.kind === "novel" ? "novel" : undefined,
                    createdAt: source.createdAt || now,
                    updatedAt: now,
                    nodes: source.nodes || [],
                    connections: source.connections || [],
                    chatSessions: source.chatSessions || [],
                    activeChatId: source.activeChatId || null,
                    backgroundMode: source.backgroundMode || "lines",
                    showImageInfo: source.showImageInfo || false,
                    viewport: source.viewport || initialViewport,
                    directorScenes: source.directorScenes || [],
                };
                set((state) => ({ projects: [project, ...state.projects] }));
                return project.id;
            },
            openProject: (id) => {
                return get().projects.find((item) => item.id === id) || null;
            },
            renameProject: (id, title) =>
                set((state) => ({
                    projects: state.projects.map((project) => (project.id === id ? { ...project, title: title.trim() || project.title, updatedAt: new Date().toISOString() } : project)),
                })),
            deleteProjects: (ids) => {
                set((state) => ({
                    projects: state.projects.filter((project) => !ids.includes(project.id)),
                }));
                for (const id of ids) void removeCanvasWorkspace(id).catch(() => undefined);
            },
            replaceProjects: (projects) => set({ projects }),
            markCloudSynced: () => set({ cloudSynced: true }),
            markProjectCloudSynced: (id, syncedAt) =>
                set((state) => ({
                    projects: state.projects.map((project) => (project.id === id ? { ...project, cloudSyncedAt: syncedAt } : project)),
                })),
            restoreProject: (project) =>
                set((state) => {
                    const exists = state.projects.some((item) => item.id === project.id);
                    return { projects: exists ? state.projects.map((item) => (item.id === project.id ? project : item)) : [project, ...state.projects] };
                }),
            updateProject: (id, patch) =>
                set((state) => ({
                    projects: state.projects.map((project) => (project.id === id ? { ...project, ...patch, updatedAt: new Date().toISOString() } : project)),
                })),
        }),
        {
            name: CANVAS_STORE_KEY,
            storage: canvasStorage,
            partialize: (state) =>
                ({
                    projects: state.projects,
                }) as StorageValue<CanvasStore>["state"],
            onRehydrateStorage: () => () => {
                useCanvasStore.setState({ hydrated: true, cloudSynced: true });
            },
        },
    ),
);
