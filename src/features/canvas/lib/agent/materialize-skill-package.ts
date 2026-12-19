import type { BuiltinSkill } from "@canvas/lib/agent/builtin-skills";
import { writeWorkspaceTextFile } from "@canvas/lib/project-workspace-fs";
import { isTauri } from "@canvas/services/fs-store";

export function skillWorkspaceRoot(skillName: string) {
    return `.minimalist/skills/${skillName}`;
}

/** Unpack a shipped/installed skill into the current project so references and scripts are readable. */
export async function materializeSkillPackage(skill: BuiltinSkill, projectId: string) {
    if (!isTauri() || !projectId || !skill.name) return "";
    const root = skillWorkspaceRoot(skill.name);
    const skillMd = `---\nname: ${skill.name}\ndescription: |\n${skill.description
        .split(/\r?\n/)
        .map((line) => `  ${line}`)
        .join("\n")}\n---\n\n${skill.instructions.trim()}\n`;
    await writeWorkspaceTextFile(projectId, `${root}/SKILL.md`, skillMd);
    for (const [relative, body] of Object.entries(skill.files || {})) {
        if (!relative || relative.includes("..")) continue;
        await writeWorkspaceTextFile(projectId, `${root}/${relative.replace(/\\/g, "/")}`, body);
    }
    return root;
}
