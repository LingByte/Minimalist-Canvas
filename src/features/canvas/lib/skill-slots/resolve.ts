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
