import { create } from "zustand";

import { createEmptyProductionState } from "@canvas/lib/production/defaults";
import { ensureProduction, getProduction, saveProduction } from "@canvas/lib/production/repository";
import { enqueueProductionWrite } from "@canvas/lib/production/write-queue";
import type { ProductionState } from "@canvas/lib/production/types";

type ProductionStore = {
    scriptId: string | null;
    state: ProductionState | null;
    loading: boolean;
    saving: boolean;
    dirty: boolean;
    error: string;
    load: (scriptId: string, seed?: Partial<ProductionState>) => Promise<ProductionState>;
    update: (recipe: (state: ProductionState) => ProductionState) => void;
    save: () => Promise<void>;
    /** Cancel debounce and write the current in-memory state to disk now. */
    persistNow: () => Promise<void>;
    /**
     * Apply a recipe and save immediately. Call only from inside
     * `enqueueProductionWrite(scriptId)` — does not re-enter the queue.
     */
    commitLive: (recipe: (state: ProductionState) => ProductionState) => Promise<ProductionState>;
    /** Flush pending edits to disk, then clear the in-memory editor session. */
    flushAndReset: () => Promise<void>;
    reset: () => void;
};

let saveTimer: number | null = null;

function clearSaveTimer() {
    if (saveTimer) window.clearTimeout(saveTimer);
    saveTimer = null;
}

async function writeLiveSnapshot(): Promise<void> {
    const { scriptId, state, loading } = useProductionStore.getState();
    if (!scriptId || !state || loading) return;
    // Capture ids up front; state may keep changing while we await.
    const key = scriptId;
    await enqueueProductionWrite(key, async () => {
        const latest = useProductionStore.getState();
        if (latest.scriptId !== key || !latest.state) return;
        useProductionStore.setState({ saving: true });
        try {
            const record = await saveProduction(key, latest.state);
            const after = useProductionStore.getState();
            if (after.scriptId === key) {
                useProductionStore.setState({
                    state: record.state,
                    saving: false,
                    dirty: false,
                    error: "",
                });
            } else {
                useProductionStore.setState({ saving: false });
            }
        } catch (error) {
            useProductionStore.setState({
                saving: false,
                error: error instanceof Error ? error.message : String(error),
            });
        }
    });
}

export const useProductionStore = create<ProductionStore>((set, get) => ({
    scriptId: null,
    state: null,
    loading: false,
    saving: false,
    dirty: false,
    error: "",
    load: async (scriptId, seed) => {
        const key = scriptId.trim();
        set({ loading: true, error: "", scriptId: key });
        return enqueueProductionWrite(key, async () => {
            try {
                const record = await ensureProduction(key, seed);
                // Another navigation may have moved on; only apply if still this script.
                if (get().scriptId !== key) return record.state;
                set({ state: record.state, loading: false, dirty: false, error: "" });
                return record.state;
            } catch (error) {
                if (get().scriptId !== key) return createEmptyProductionState(seed);
                // Keep the editor empty instead of installing a blank snapshot that could later be saved.
                set({
                    loading: false,
                    error: error instanceof Error ? error.message : String(error),
                    state: null,
                });
                throw error instanceof Error ? error : new Error(String(error));
            }
        });
    },
    update: (recipe) => {
        const current = get().state;
        const scriptId = get().scriptId;
        if (!current || !scriptId) return;
        const next = recipe(current);
        set({ state: next, dirty: true });
        clearSaveTimer();
        saveTimer = window.setTimeout(() => {
            void get().persistNow();
        }, 700);
    },
    save: async () => {
        await get().persistNow();
    },
    persistNow: async () => {
        clearSaveTimer();
        await writeLiveSnapshot();
    },
    commitLive: async (recipe) => {
        const scriptId = get().scriptId;
        const current = get().state;
        if (!scriptId || !current) throw new Error("live production state missing");
        clearSaveTimer();
        const next = recipe(current);
        set({ state: next, dirty: true, saving: true });
        try {
            const record = await saveProduction(scriptId, next);
            if (get().scriptId === scriptId) {
                set({ state: record.state, dirty: false, saving: false, error: "" });
                return record.state;
            }
            set({ saving: false });
            return record.state;
        } catch (error) {
            set({
                saving: false,
                error: error instanceof Error ? error.message : String(error),
            });
            throw error;
        }
    },
    flushAndReset: async () => {
        clearSaveTimer();
        const scriptId = get().scriptId;
        if (scriptId) {
            try {
                // Wait behind any in-flight image patches, then persist the latest live snapshot.
                await enqueueProductionWrite(scriptId, async () => {
                    const latest = get();
                    if (latest.scriptId === scriptId && latest.state) {
                        await saveProduction(scriptId, latest.state);
                    }
                });
            } catch {
                // Still clear the session so navigation is not blocked.
            }
        }
        set({ scriptId: null, state: null, loading: false, saving: false, dirty: false, error: "" });
    },
    reset: () => {
        clearSaveTimer();
        set({ scriptId: null, state: null, loading: false, saving: false, dirty: false, error: "" });
    },
}));

export async function peekProductionState(scriptId: string): Promise<ProductionState | null> {
    const record = await getProduction(scriptId);
    return record?.state || null;
}
