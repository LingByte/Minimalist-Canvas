import { kvStore } from "@canvas/services/fs-store";

import { createEmptyProductionState, normalizeProductionState } from "./defaults";
import type { ProductionRecord, ProductionState } from "./types";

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
    return {
        scriptId: key,
        state,
        updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : state.updatedAt || nowIso(),
    };
}

export async function saveProduction(scriptId: string, state: ProductionState): Promise<ProductionRecord> {
    const key = scriptId.trim();
    if (!key) throw new Error("scriptId required");
    const stamp = nowIso();
    const nextState: ProductionState = { ...state, updatedAt: stamp };
    const record: ProductionRecord = { scriptId: key, state: nextState, updatedAt: stamp };
    await store().setItem(key, record);
    return record;
}

export async function ensureProduction(scriptId: string, seed?: Partial<ProductionState>): Promise<ProductionRecord> {
    const existing = await getProduction(scriptId);
    if (existing) return existing;
    return saveProduction(scriptId, createEmptyProductionState(seed));
}

export async function deleteProduction(scriptId: string): Promise<void> {
    const key = scriptId.trim();
    if (!key) return;
    await store().removeItem(key);
}
