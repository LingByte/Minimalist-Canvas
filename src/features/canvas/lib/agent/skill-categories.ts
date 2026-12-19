import { isShippedBuiltinSkill, type BuiltinSkill } from "@canvas/lib/agent/builtin-skills";
import { compareNovelSkills } from "@canvas/lib/agent/skill-display";

/** Coarse groups for the skills library — keeps 50+ packs browsable. */
export type SkillCategoryId =
    | "short-drama"
    | "novel"
    | "craft"
    | "canvas"
    | "installed";

export const SKILL_CATEGORY_ORDER: SkillCategoryId[] = [
    "short-drama",
    "novel",
    "craft",
    "canvas",
    "installed",
];

export function skillCategory(skill: Pick<BuiltinSkill, "name" | "path">): SkillCategoryId {
    if (!isShippedBuiltinSkill(skill)) return "installed";

    const name = skill.name;
    if (name === "short-drama" || name.startsWith("short-drama-")) return "short-drama";
    if (name.startsWith("novel-") || name === "character-refs") return "novel";
    if (name.startsWith("sw-")) return "craft";
    if (skill.path.startsWith("shipped:") && !skill.path.includes("bundled/")) {
        return "canvas";
    }
    return "craft";
}

export function groupSkillsByCategory<T extends Pick<BuiltinSkill, "name" | "path">>(skills: T[]) {
    const buckets = new Map<SkillCategoryId, T[]>();
    for (const id of SKILL_CATEGORY_ORDER) buckets.set(id, []);
    for (const skill of skills) {
        const id = skillCategory(skill);
        buckets.get(id)!.push(skill);
    }
    return SKILL_CATEGORY_ORDER.map((id) => {
        const skills = buckets.get(id) || [];
        if (id === "novel") skills.sort(compareNovelSkills);
        return { id, skills };
    }).filter((group) => group.skills.length > 0);
}
