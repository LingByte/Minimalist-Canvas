import type { BuiltinSkill } from "@canvas/lib/agent/builtin-skills";

/** Novel-adaptation pack order shown in the skills library. */
export const NOVEL_SKILL_ORDER = [
    "novel-outline",
    "novel-characters",
    "character-refs",
    "novel-art",
    "novel-script",
    "novel-staging",
    "novel-storyboard",
    "novel-continuity",
] as const;

const NOVEL_SKILL_RANK = new Map<string, number>(NOVEL_SKILL_ORDER.map((name, index) => [name, index]));

export function skillSummary(description: string, maxChars = 72) {
    const text = description
        .replace(/\r\n/g, "\n")
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line && !/^use when\b/i.test(line) && line !== "|")
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
    if (!text) return "";
    const sentence = text.split(/(?<=[。！？!?])\s*|(?<=\.)\s+/)[0] || text;
    const clause = sentence.split(/[：:]/)[0]?.trim() || sentence;
    const chosen = clause.length >= 8 && clause.length < sentence.length ? clause : sentence;
    if (chosen.length <= maxChars) return chosen;
    return `${chosen.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

export function skillCardBlurb(description: string, localizedSummary = "", empty = "") {
    const localized = localizedSummary.trim();
    if (localized && localized !== description) return localized;
    return skillSummary(description) || description || empty;
}

export function skillSearchText(skill: Pick<BuiltinSkill, "name" | "description">, title = "") {
    return [skill.name, title, skill.description].filter(Boolean).join(" ").toLowerCase();
}

export function compareNovelSkills(a: Pick<BuiltinSkill, "name">, b: Pick<BuiltinSkill, "name">) {
    const rankA = NOVEL_SKILL_RANK.get(a.name);
    const rankB = NOVEL_SKILL_RANK.get(b.name);
    if (rankA != null && rankB != null) return rankA - rankB;
    if (rankA != null) return -1;
    if (rankB != null) return 1;
    return a.name.localeCompare(b.name);
}

export function canvasSkillRuntimeNote(skillName: string) {
    const extra =
        skillName === "character-refs"
            ? "- Prefer workbench_image_generate or canvas image nodes for pictures. Do not configure ComfyUI / OpenAI unless the user provided those credentials."
            : skillName === "novel-storyboard"
              ? "- When the user wants shots on the canvas, write them into a Script node storyboard."
              : "";
    return [
        `Canvas runtime for "${skillName}":`,
        `- Treat \`{baseDir}\` as the skill package root. If a project workspace is open, files are unpacked to \`.minimalist/skills/${skillName}/\`.`,
        "- Built-in agent tools cannot execute Node. Write JSON / Markdown deliverables into the workspace.",
        "- If a workspace terminal is available, run the skill scripts there for validate / render / selftest. Never claim scripts ran unless the terminal output is present.",
        "- Read `references/` and `examples/` from the package before improvising schema.",
        extra,
    ]
        .filter(Boolean)
        .join("\n");
}
