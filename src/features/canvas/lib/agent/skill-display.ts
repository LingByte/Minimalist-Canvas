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

export const OVERSEAS_ASSETS_SKILL = "short-drama-overseas-assets";

export function canvasSkillRuntimeNote(skillName: string) {
    if (skillName === OVERSEAS_ASSETS_SKILL) {
        return [
            `Canvas runtime for "${skillName}":`,
            "- 内置助手无法生成 xlsx。改为交付同样列结构的表格：编辑器模式下用 workspace_write_file 把分析单写成 Markdown、每张表写成一个 CSV（默认目录 assets-breakdown/<剧名>/）；没有文件写入工具时直接在对话中给出 Markdown 表格。",
            "- 用户和剧本都没有指明目标市场（北美 / 拉丁美洲）时，先问清楚再开始。",
            "- 角色较多时分批完成分析单和表格，每批写完就落盘。",
            "- 尚未出图时，「落实情况」列写「待出图核验」。",
        ].join("\n");
    }
    const extra =
        skillName === "character-refs"
            ? "- Prefer canvas image nodes for pictures. workbench_image_generate may run in the background, waits until success or failure, and must not switch pages. Do not configure ComfyUI / OpenAI unless the user provided those credentials."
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
