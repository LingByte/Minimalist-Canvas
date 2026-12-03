import { create } from "zustand";

import {
    createScript,
    deleteScript,
    getScript,
    listScripts,
    updateScript,
} from "@canvas/lib/scripts/script-repository";
import type { ScriptCreateInput, ScriptRecord, ScriptUpdateInput } from "@canvas/lib/scripts/types";

type ScriptStore = {
    scripts: ScriptRecord[];
    loading: boolean;
    loaded: boolean;
    error: string;
    load: (force?: boolean) => Promise<void>;
    get: (id: string) => Promise<ScriptRecord | null>;
    create: (input?: ScriptCreateInput) => Promise<ScriptRecord>;
    update: (id: string, patch: ScriptUpdateInput) => Promise<ScriptRecord>;
    remove: (id: string) => Promise<void>;
};

export const useScriptStore = create<ScriptStore>((set, get) => ({
    scripts: [],
    loading: false,
    loaded: false,
    error: "",
    load: async (force = false) => {
        if (get().loading || (get().loaded && !force)) return;
        set({ loading: true, error: "" });
        try {
            const scripts = await listScripts();
            set({ scripts, loading: false, loaded: true, error: "" });
        } catch (error) {
            set({
                loading: false,
                loaded: true,
                error: error instanceof Error ? error.message : String(error),
            });
        }
    },
    get: async (id) => {
        const cached = get().scripts.find((item) => item.id === id);
        if (cached) return cached;
        return getScript(id);
    },
    create: async (input) => {
        const record = await createScript(input);
        set((state) => ({
            scripts: [record, ...state.scripts.filter((item) => item.id !== record.id)],
            loaded: true,
        }));
        return record;
    },
    update: async (id, patch) => {
        const record = await updateScript(id, patch);
        set((state) => ({
            scripts: [record, ...state.scripts.filter((item) => item.id !== record.id)].sort((a, b) =>
                b.updatedAt.localeCompare(a.updatedAt),
            ),
        }));
        return record;
    },
    remove: async (id) => {
        await deleteScript(id);
        set((state) => ({ scripts: state.scripts.filter((item) => item.id !== id) }));
    },
}));
