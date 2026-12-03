import { nanoid } from "nanoid";

import { kvStore } from "@canvas/services/fs-store";

import type { ScriptCreateInput, ScriptRecord, ScriptSource, ScriptUpdateInput } from "./types";
import { SCRIPT_SOURCES } from "./types";

const STORE_NAME = "scripts";
const INDEX_KEY = "__index__";

type ScriptIndex = { ids: string[] };

function store() {
    return kvStore(STORE_NAME);
}

function nowIso() {
    return new Date().toISOString();
}

function isScriptSource(value: unknown): value is ScriptSource {
    return typeof value === "string" && (SCRIPT_SOURCES as readonly string[]).includes(value);
}

function normalizeRecord(raw: unknown): ScriptRecord | null {
    if (!raw || typeof raw !== "object") return null;
    const row = raw as Partial<ScriptRecord>;
    if (typeof row.id !== "string" || !row.id.trim()) return null;
    if (typeof row.title !== "string") return null;
    if (!isScriptSource(row.source)) return null;
    if (typeof row.content !== "string") return null;
    if (typeof row.createdAt !== "string" || typeof row.updatedAt !== "string") return null;
    return {
        id: row.id,
        title: row.title,
        source: row.source,
        content: row.content,
        workspace: row.workspace && typeof row.workspace === "object" ? row.workspace : undefined,
        workRoot: typeof row.workRoot === "string" ? row.workRoot : undefined,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    };
}

async function readIndex(): Promise<string[]> {
    const raw = await store().getItem<ScriptIndex>(INDEX_KEY);
    if (!raw || !Array.isArray(raw.ids)) return [];
    return raw.ids.filter((id): id is string => typeof id === "string" && id.trim().length > 0 && id !== INDEX_KEY);
}

async function writeIndex(ids: string[]) {
    const unique = [...new Set(ids.filter((id) => id && id !== INDEX_KEY))];
    await store().setItem(INDEX_KEY, { ids: unique } satisfies ScriptIndex);
}

export async function listScripts(): Promise<ScriptRecord[]> {
    const ids = await readIndex();
    const records: ScriptRecord[] = [];
    for (const id of ids) {
        const raw = await store().getItem<unknown>(id);
        const record = normalizeRecord(raw);
        if (record) records.push(record);
    }
    records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return records;
}

export async function getScript(id: string): Promise<ScriptRecord | null> {
    const key = id.trim();
    if (!key || key === INDEX_KEY) return null;
    return normalizeRecord(await store().getItem<unknown>(key));
}

export async function createScript(input: ScriptCreateInput = {}): Promise<ScriptRecord> {
    const stamp = nowIso();
    const record: ScriptRecord = {
        id: nanoid(12),
        title: (input.title || "").trim() || "Untitled",
        source: input.source || "blank",
        content: input.content || "",
        workspace: input.workspace,
        workRoot: input.workRoot,
        createdAt: stamp,
        updatedAt: stamp,
    };
    await store().setItem(record.id, record);
    const ids = await readIndex();
    if (!ids.includes(record.id)) {
        ids.unshift(record.id);
        await writeIndex(ids);
    }
    return record;
}

export async function updateScript(id: string, patch: ScriptUpdateInput): Promise<ScriptRecord> {
    const existing = await getScript(id);
    if (!existing) throw new Error(`script not found: ${id}`);
    const next: ScriptRecord = {
        ...existing,
        title: patch.title !== undefined ? patch.title.trim() || existing.title : existing.title,
        content: patch.content !== undefined ? patch.content : existing.content,
        source: patch.source !== undefined ? patch.source : existing.source,
        workspace: patch.workspace !== undefined ? patch.workspace : existing.workspace,
        workRoot: patch.workRoot === null ? undefined : patch.workRoot !== undefined ? patch.workRoot : existing.workRoot,
        updatedAt: nowIso(),
    };
    await store().setItem(next.id, next);
    return next;
}

export async function deleteScript(id: string): Promise<void> {
    const key = id.trim();
    if (!key || key === INDEX_KEY) return;
    await store().removeItem(key);
    const ids = await readIndex();
    await writeIndex(ids.filter((item) => item !== key));
}
