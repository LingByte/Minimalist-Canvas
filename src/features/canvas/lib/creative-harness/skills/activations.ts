import type { BuiltinSkill } from "@canvas/lib/agent/builtin-skills";
import type { WorkProfile } from "../contracts";
import { formatActivatedSkillGuidance, hydrateSkillResources } from "./skill-resources";

export type ProfileSkillActivation = {
    forcedSkillIds: string[];
    recommendedSkillIds: string[];
    missingRequired: string[];
    skills: BuiltinSkill[];
    guidance: string;
};

export class MissingRequiredSkillsError extends Error {
    readonly missing: string[];
    readonly profileId: string;

    constructor(profileId: string, missing: string[]) {
        super(`Profile ${profileId} missing required skills: ${missing.join(", ")}`);
        this.name = "MissingRequiredSkillsError";
        this.profileId = profileId;
        this.missing = missing;
    }
}

/**
 * Fail-closed profile skill activation: required IDs must resolve to loaded skills.
 * Recommended IDs are optional and only included when `includeRecommended` is true.
 */
export function resolveProfileSkillActivations(
    skills: BuiltinSkill[],
    profile: WorkProfile,
    options: { includeRecommended?: boolean; hydrateReferences?: boolean } = {},
): ProfileSkillActivation {
    const byName = new Map(skills.map((skill) => [skill.name, skill]));
    const missingRequired = profile.requiredSkillIds.filter((id) => !byName.get(id)?.instructions?.trim());
    if (missingRequired.length) {
        throw new MissingRequiredSkillsError(profile.id, missingRequired);
    }

    const forcedSkillIds = [...profile.requiredSkillIds];
    const recommendedSkillIds = options.includeRecommended
        ? profile.recommendedSkillIds.filter((id) => byName.get(id)?.instructions?.trim())
        : [];
    const activatedIds = [...new Set([...forcedSkillIds, ...recommendedSkillIds])];
    const activated = activatedIds.map((id) => byName.get(id)!);

    const hydrate = options.hydrateReferences !== false;
    const chunks = activated.map((skill) => {
        const resources = hydrate ? hydrateSkillResources(skill) : [];
        return formatActivatedSkillGuidance(skill, resources);
    });

    return {
        forcedSkillIds,
        recommendedSkillIds,
        missingRequired: [],
        skills: activated,
        guidance: chunks.filter(Boolean).join("\n\n"),
    };
}

/** Soft resolve for UI: returns missing instead of throwing. */
export function tryResolveProfileSkillActivations(
    skills: BuiltinSkill[],
    profile: WorkProfile,
    options: { includeRecommended?: boolean; hydrateReferences?: boolean } = {},
): ProfileSkillActivation {
    try {
        return resolveProfileSkillActivations(skills, profile, options);
    } catch (error) {
        if (error instanceof MissingRequiredSkillsError) {
            return {
                forcedSkillIds: profile.requiredSkillIds,
                recommendedSkillIds: options.includeRecommended ? profile.recommendedSkillIds : [],
                missingRequired: error.missing,
                skills: [],
                guidance: "",
            };
        }
        throw error;
    }
}

/** Union role skill ids with profile forced set (role methods stay primary order). */
export function unionRoleAndForcedSkillIds(roleSkillIds: readonly string[], forcedSkillIds: readonly string[]): string[] {
    return [...new Set([...roleSkillIds, ...forcedSkillIds])];
}
