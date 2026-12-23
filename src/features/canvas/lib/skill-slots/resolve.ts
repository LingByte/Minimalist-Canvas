import type { BuiltinSkill } from "@canvas/lib/agent/builtin-skills";

import type { SkillSlotBindings, SkillSlotId } from "./types";

/** Resolve 0–1 bound skills for a workflow slot from the current skill list. */
export function resolveBoundSkills(
    slot: SkillSlotId,
    bindings: SkillSlotBindings,
    skills: BuiltinSkill[],
): BuiltinSkill[] {
    const name = bindings[slot]?.trim();
    if (!name) return [];
    const found = skills.find((skill) => skill.name === name);
    return found ? [found] : [];
}

function uniqueSkills(skills: Array<BuiltinSkill | undefined>) {
    const seen = new Set<string>();
    const out: BuiltinSkill[] = [];
    for (const skill of skills) {
        if (!skill || seen.has(skill.name)) continue;
        seen.add(skill.name);
        out.push(skill);
    }
    return out;
}

function findSkill(skills: BuiltinSkill[], name: string) {
    return skills.find((skill) => skill.name === name);
}

/** Novel adaptation outline skills: novel-outline first, then optional bound convert skill. */
export function resolveAdaptOutlineSkills(bindings: SkillSlotBindings, skills: BuiltinSkill[]) {
    return uniqueSkills([
        findSkill(skills, "novel-outline"),
        findSkill(skills, "novel-characters"),
        ...resolveBoundSkills("adapt.convert", bindings, skills),
    ]);
}

/** Novel adaptation episode skills: novel-script first, then optional bound convert skill. */
export function resolveAdaptEpisodeSkills(bindings: SkillSlotBindings, skills: BuiltinSkill[]) {
    return uniqueSkills([findSkill(skills, "novel-script"), ...resolveBoundSkills("adapt.convert", bindings, skills)]);
}

export function skillInstructionBlock(skills: BuiltinSkill[], maxChars = 12_000) {
    if (!skills.length) return "";
    return skills
        .map((skill) => {
            const body = skill.instructions.trim();
            const clipped = body.length > maxChars ? `${body.slice(0, maxChars)}…` : body;
            return `## Skill: ${skill.name}\n${skill.description ? `${skill.description}\n\n` : ""}${clipped}`;
        })
        .join("\n\n");
}
