import { parseSkillFile, type BuiltinSkill } from "@canvas/lib/agent/builtin-skills";
import {
    collectHydratedSkillGuidance,
    formatActivatedSkillGuidance,
    hydrateSkillResources,
} from "@canvas/lib/creative-harness/skills/skill-resources";
import {
    resolveProfileSkillActivations,
    tryResolveProfileSkillActivations,
    unionRoleAndForcedSkillIds,
} from "@canvas/lib/creative-harness/skills/activations";
import type { WorkProfileId } from "@canvas/lib/creative-harness/contracts";
import { requireProfile } from "@canvas/lib/creative-harness/profiles";
import { listWorkspaceChildren, readWorkspaceTextFile } from "@canvas/lib/project-workspace-fs";
import { isTauri } from "@canvas/services/fs-store";

const PROJECT_SKILL_DIR = ".minimalist/skills";

/** Load SKILL.md packs copied into the novel workspace (project-scoped; do not overwrite global installs). */
export async function loadProjectWorkspaceSkills(projectId: string): Promise<BuiltinSkill[]> {
    if (!isTauri() || !projectId) return [];
    try {
        const listing = await listWorkspaceChildren(projectId, PROJECT_SKILL_DIR);
        const skills: BuiltinSkill[] = [];
        for (const dir of listing.directories) {
            const name = dir.split("/").pop();
            if (!name) continue;
            const rel = `${PROJECT_SKILL_DIR}/${name}/SKILL.md`;
            try {
                const md = await readWorkspaceTextFile(projectId, rel);
                const parsed = parseSkillFile(md, name);
                if (!parsed) continue;
                const files = await loadProjectSkillFiles(projectId, name);
                skills.push({
                    ...parsed,
                    path: `project:${rel}`,
                    ...(Object.keys(files).length ? { files } : {}),
                });
            } catch {
                // skip unreadable
            }
        }
        return skills;
    } catch {
        return [];
    }
}

async function loadProjectSkillFiles(projectId: string, skillName: string): Promise<Record<string, string>> {
    const files: Record<string, string> = {};
    const refsDir = `${PROJECT_SKILL_DIR}/${skillName}/references`;
    try {
        const listing = await listWorkspaceChildren(projectId, refsDir);
        for (const file of listing.files) {
            const base = file.split("/").pop();
            if (!base || !/\.(md|txt)$/i.test(base)) continue;
            const rel = `references/${base}`;
            try {
                files[rel] = await readWorkspaceTextFile(projectId, `${refsDir}/${base}`);
            } catch {
                // skip
            }
        }
    } catch {
        // no references dir
    }
    return files;
}

export function mergeProjectSkills(base: BuiltinSkill[], projectSkills: BuiltinSkill[]): BuiltinSkill[] {
    const byName = new Map(base.map((skill) => [skill.name, skill]));
    for (const skill of projectSkills) {
        // Bundled skills with references win over shallow project SKILL.md-only copies.
        const existing = byName.get(skill.name);
        if (!existing) {
            byName.set(skill.name, skill);
            continue;
        }
        const existingRefs = Object.keys(existing.files || {}).length;
        const nextRefs = Object.keys(skill.files || {}).length;
        if (nextRefs > existingRefs) byName.set(skill.name, skill);
    }
    return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** @deprecated Prefer profileRequiredSkillIds / collectForcedProfileSkillGuidance */
export const EDITOR_PROFILE_SKILL_IDS = ["novel-continuity", "longform-writing", "story-review"] as const;

export function profileRequiredSkillIds(profileId: WorkProfileId | string = "longform-novel"): string[] {
    return [...requireProfile(profileId).requiredSkillIds];
}

export function collectForcedProfileSkillGuidance(
    skills: BuiltinSkill[],
    profileId: WorkProfileId | string = "longform-novel",
    options: { includeRecommended?: boolean } = {},
): { guidance: string; missingRequired: string[]; forcedSkillIds: string[] } {
    const profile = requireProfile(profileId);
    const resolved = tryResolveProfileSkillActivations(skills, profile, {
        includeRecommended: options.includeRecommended,
        hydrateReferences: true,
    });
    return {
        guidance: resolved.guidance,
        missingRequired: resolved.missingRequired,
        forcedSkillIds: resolved.forcedSkillIds,
    };
}

export function collectProfileSkillGuidance(skills: BuiltinSkill[], ids: readonly string[] = EDITOR_PROFILE_SKILL_IDS): string {
    return collectHydratedSkillGuidance(skills, ids, { failClosed: false });
}

export function collectRoleSkillGuidance(
    skills: BuiltinSkill[],
    roleSkillIds: readonly string[],
    profileId: WorkProfileId | string = "longform-novel",
): string {
    const forced = profileRequiredSkillIds(profileId);
    const ids = unionRoleAndForcedSkillIds(roleSkillIds, forced);
    return collectHydratedSkillGuidance(skills, ids, { failClosed: false });
}

export {
    resolveProfileSkillActivations,
    tryResolveProfileSkillActivations,
    formatActivatedSkillGuidance,
    hydrateSkillResources,
};
