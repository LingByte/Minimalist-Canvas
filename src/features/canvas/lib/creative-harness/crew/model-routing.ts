import type { HarnessFileStore } from "../contracts";
import type { CrewRoleId } from "./roles";
import { CREW_ROSTER } from "./roles";

export const CREW_MODELS_PATH = ".minimalist/harness/crew-models.json";

export type CrewModelMap = Partial<Record<CrewRoleId, string>>;

export function defaultCrewModelMap(): CrewModelMap {
    return Object.fromEntries(CREW_ROSTER.map((role) => [role.id, ""])) as CrewModelMap;
}

export function resolveCrewModel(map: CrewModelMap | undefined, role: CrewRoleId, fallback: string): string {
    const assigned = map?.[role]?.trim();
    return assigned || fallback;
}

export function parseCrewModelMap(raw: string): CrewModelMap {
    try {
        const parsed = JSON.parse(raw) as { roles?: CrewModelMap } | CrewModelMap;
        if (parsed && typeof parsed === "object" && "roles" in parsed && parsed.roles) return parsed.roles;
        return (parsed as CrewModelMap) || {};
    } catch {
        return {};
    }
}

export function serializeCrewModelMap(map: CrewModelMap): string {
    return JSON.stringify({ version: 1, roles: map }, null, 2);
}

const LS_PREFIX = "canvas-crew-models:";

export function loadCrewModelMapLocal(projectId: string): CrewModelMap {
    if (typeof window === "undefined") return {};
    try {
        const raw = localStorage.getItem(`${LS_PREFIX}${projectId}`);
        return raw ? parseCrewModelMap(raw) : {};
    } catch {
        return {};
    }
}

export async function loadCrewModelMapFromFiles(files: HarnessFileStore): Promise<CrewModelMap> {
    try {
        if (!(await files.exists(CREW_MODELS_PATH))) return {};
        return parseCrewModelMap(await files.readText(CREW_MODELS_PATH));
    } catch {
        return {};
    }
}

export async function persistCrewModelMap(files: HarnessFileStore, map: CrewModelMap): Promise<void> {
    await files.writeText(CREW_MODELS_PATH, serializeCrewModelMap(map));
}

export function saveCrewModelMapLocal(projectId: string, map: CrewModelMap) {
    if (typeof window === "undefined") return;
    try {
        localStorage.setItem(`${LS_PREFIX}${projectId}`, serializeCrewModelMap(map));
    } catch {
        // ignore
    }
}
