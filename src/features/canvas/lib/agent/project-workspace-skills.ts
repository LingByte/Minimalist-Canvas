import { parseSkillFile, type BuiltinSkill } from "@canvas/lib/agent/builtin-skills";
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
                skills.push({ ...parsed, path: `project:${rel}` });
            } catch {
                // skip unreadable
            }
        }
        return skills;
    } catch {
        return [];
    }
}

export function mergeProjectSkills(base: BuiltinSkill[], projectSkills: BuiltinSkill[]): BuiltinSkill[] {
    const byName = new Map(base.map((skill) => [skill.name, skill]));
    for (const skill of projectSkills) {
        if (!byName.has(skill.name)) byName.set(skill.name, skill);
    }
    return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export const EDITOR_PROFILE_SKILL_IDS = ["novel-continuity", "longform-writing", "story-review"] as const;

export function collectProfileSkillGuidance(skills: BuiltinSkill[], ids: readonly string[] = EDITOR_PROFILE_SKILL_IDS): string {
    const chunks: string[] = [];
    for (const id of ids) {
        const skill = skills.find((item) => item.name === id);
        if (!skill?.instructions) continue;
        chunks.push(`### ${skill.name}\n${skill.instructions.trim()}`);
    }
    return chunks.join("\n\n");
}
