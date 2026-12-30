import { kvStore } from "@canvas/services/fs-store";

import { createEmptyProductionState, normalizeProductionState, productionStateHasContent } from "./defaults";
import { removeProductionFolder, syncProductionFolder } from "./production-folder";
import type { ProductionRecord, ProductionState } from "./types";

async function mirrorProductionFolder(scriptId: string, state: ProductionState) {
    try {
        await syncProductionFolder(scriptId, state);
    } catch {
        // Folder mirroring is for inspection; the kv record remains the source of truth.
    }
}

const STORE_NAME = "script-production";

function store() {
    return kvStore(STORE_NAME);
}

function nowIso() {
    return new Date().toISOString();
}

export async function getProduction(scriptId: string): Promise<ProductionRecord | null> {
    const key = scriptId.trim();
    if (!key) return null;
    const raw = await store().getItem<unknown>(key);
    if (!raw || typeof raw !== "object") return null;
    const row = raw as Partial<ProductionRecord> & { state?: unknown };
    const state = normalizeProductionState(row.state ?? raw);
    if (!state) return null;
    const record = {
        scriptId: key,
        state,
        updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : state.updatedAt || nowIso(),
    };
    void mirrorProductionFolder(key, state);
    return record;
}

export async function saveProduction(scriptId: string, state: ProductionState): Promise<ProductionRecord> {
    const key = scriptId.trim();
    if (!key) throw new Error("scriptId required");
    const existing = await getProduction(key);
    // A failed load or HMR remount can briefly hold an empty snapshot. Never let that
    // wipe a previously populated production record.
    if (existing && productionStateHasContent(existing.state) && !productionStateHasContent(state)) {
        await mirrorProductionFolder(key, existing.state);
        return existing;
    }
    const stamp = nowIso();
    const nextState: ProductionState = { ...state, updatedAt: stamp };
    const record: ProductionRecord = { scriptId: key, state: nextState, updatedAt: stamp };
    await store().setItem(key, record);
    await mirrorProductionFolder(key, nextState);
    return record;
}

export async function ensureProduction(scriptId: string, seed?: Partial<ProductionState>): Promise<ProductionRecord> {
    const existing = await getProduction(scriptId);
    if (existing) return existing;
    const raw = await store().getItem<unknown>(scriptId.trim());
    // File exists but could not be normalized — do not replace it with an empty record.
    if (raw != null) throw new Error("production record unreadable");
    return saveProduction(scriptId, createEmptyProductionState(seed));
}

export async function deleteProduction(scriptId: string): Promise<void> {
    const key = scriptId.trim();
    if (!key) return;
    await store().removeItem(key);
    try {
        await removeProductionFolder(key);
    } catch {
        // Keep going if the inspectable folder is already gone.
    }
}

export async function listProductionRecords(): Promise<ProductionRecord[]> {
    const records: ProductionRecord[] = [];
    await store().iterate<unknown, void>((raw, key) => {
        if (!raw || typeof raw !== "object") return;
        const row = raw as Partial<ProductionRecord> & { state?: unknown };
        const state = normalizeProductionState(row.state ?? raw);
        if (!state) return;
        records.push({
            scriptId: key,
            state,
            updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : state.updatedAt || new Date().toISOString(),
        });
    });
    return records;
}
