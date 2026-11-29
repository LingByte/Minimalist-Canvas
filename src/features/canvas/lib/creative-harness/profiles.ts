import type { WorkProfile } from "./contracts";

export const WORK_PROFILES: readonly WorkProfile[] = [
    {
        id: "workspace-default",
        title: "Creative workspace",
        capabilityIds: ["workspace", "adaptation", "translation", "visual"],
        requiredSkillIds: [],
        recommendedSkillIds: [],
    },
    {
        id: "longform-novel",
        title: "Long-form novel",
        capabilityIds: [
            "workspace",
            "longform",
            "short-fiction",
            "script",
            "storyboard",
            "interactive-film",
            "interactive-world",
            "adaptation",
            "translation",
            "visual",
        ],
        requiredSkillIds: ["novel-continuity", "longform-writing"],
        recommendedSkillIds: ["story-review", "story-deslop", "humanizer-chinese", "aigc-check"],
    },
    {
        id: "short-fiction",
        title: "Short fiction",
        capabilityIds: ["workspace", "short-fiction", "adaptation", "visual"],
        requiredSkillIds: ["short-writing"],
        recommendedSkillIds: ["story-review"],
    },
    {
        id: "script",
        title: "Script",
        capabilityIds: ["workspace", "script", "adaptation", "visual"],
        requiredSkillIds: ["script-writing"],
        recommendedSkillIds: [],
    },
    {
        id: "storyboard",
        title: "Storyboard",
        capabilityIds: ["workspace", "storyboard", "adaptation", "visual"],
        requiredSkillIds: ["storyboard-craft"],
        recommendedSkillIds: [],
    },
    {
        id: "interactive-film",
        title: "Interactive film",
        capabilityIds: ["workspace", "interactive-film", "adaptation", "visual"],
        requiredSkillIds: ["interactive-film"],
        recommendedSkillIds: [],
    },
    {
        id: "interactive-world",
        title: "Interactive world",
        capabilityIds: ["workspace", "interactive-world", "visual"],
        requiredSkillIds: ["play-world"],
        recommendedSkillIds: [],
    },
    {
        id: "translation",
        title: "Translation",
        capabilityIds: ["workspace", "translation"],
        requiredSkillIds: ["translation-craft"],
        recommendedSkillIds: [],
    },
    {
        id: "visual-asset",
        title: "Visual asset",
        capabilityIds: ["workspace", "visual"],
        requiredSkillIds: ["story-cover"],
        recommendedSkillIds: [],
    },
] as const;

export function requireProfile(id: string): WorkProfile {
    const found = WORK_PROFILES.find((p) => p.id === id);
    if (!found) throw new Error(`Unknown work profile: ${id}`);
    return found;
}
