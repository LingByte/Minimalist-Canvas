import type { ActionHandler, ActionResult } from "../contracts";
import type { CrewModelMap } from "../crew/model-routing";
import {
    CREW_MODELS_PATH,
    loadCrewModelMapFromFiles,
    persistCrewModelMap,
    saveCrewModelMapLocal,
} from "../crew/model-routing";
import { CREW_ROSTER, isCrewRoleId, type CrewRoleId } from "../crew/roles";

/** Agents kept guessing at these actions (list_crew_models / set_crew_models) during
 *  outages; give them a real handle instead of "Unknown creative action". */
export const listCrewModels: ActionHandler = async (env) => {
    const onDisk = await loadCrewModelMapFromFiles(env.files);
    const inSession = env.crewModels || {};
    const models = Object.fromEntries(
        CREW_ROSTER.map((role) => [role.id, onDisk[role.id] ?? inSession[role.id] ?? ""]),
    ) as Record<CrewRoleId, string>;
    return {
        ok: true,
        capabilityId: "workspace",
        actionId: "list_crew_models",
        persistedPaths: [],
        meta: {
            path: CREW_MODELS_PATH,
            models,
            catalog: env.modelCatalog || null,
            note: 'Empty string = the conversation default. set_crew_models takes {models:{role: value}}; "" resets a role.',
        },
    };
};

function fail(error: string, meta?: Record<string, unknown>): ActionResult {
    return { ok: false, capabilityId: "workspace", actionId: "set_crew_models", persistedPaths: [], error, meta };
}

export const setCrewModels: ActionHandler = async (env, args) => {
    const raw =
        args.models && typeof args.models === "object" && !Array.isArray(args.models)
            ? (args.models as Record<string, unknown>)
            : args;
    const entries = Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === "string");
    if (!entries.length) {
        return fail('models: {role: value} is required; value "" resets the role to the conversation default');
    }

    const unknownRoles = entries.map(([role]) => role).filter((role) => !isCrewRoleId(role));
    if (unknownRoles.length) {
        return fail(
            `unknown crew role: ${unknownRoles.join(", ")}; roles are ${CREW_ROSTER.map((role) => role.id).join(", ")}`,
            { roles: CREW_ROSTER.map((role) => role.id) },
        );
    }

    // Only validate against a catalog when the host supplied one (memory envs in tests may not).
    const catalog = env.modelCatalog;
    const unknownValues = catalog
        ? entries.filter(([, value]) => value.trim() && !catalog.includes(value.trim())).map(([role, value]) => `${role}=${value}`)
        : [];
    if (unknownValues.length) {
        return fail(`unknown model value: ${unknownValues.join(", ")}; use a value from list_crew_models meta.catalog`, {
            catalog,
        });
    }

    const next: CrewModelMap = { ...(await loadCrewModelMapFromFiles(env.files)) };
    const changed: string[] = [];
    for (const [role, value] of entries) {
        const id = role as CrewRoleId;
        const trimmed = value.trim();
        if (trimmed) {
            next[id] = trimmed;
            changed.push(`${id} → ${trimmed}`);
        } else if (next[id] !== undefined) {
            delete next[id];
            changed.push(`${id} → default`);
        }
    }

    // The config page and the runtime read different stores (file for provenance,
    // localStorage for the session snapshot); write both so the change sticks and applies.
    await persistCrewModelMap(env.files, next);
    saveCrewModelMapLocal(env.projectId, next);

    return {
        ok: true,
        capabilityId: "workspace",
        actionId: "set_crew_models",
        persistedPaths: [CREW_MODELS_PATH],
        observations: [
            changed.length ? `Crew models updated: ${changed.join("; ")}.` : "No crew model changed.",
            "Applies to crew runs started afterwards; the configuration page reflects it immediately.",
        ],
        meta: { models: next },
    };
};
