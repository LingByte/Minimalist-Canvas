import humanizerSkillMd from "../../../../skills/humanizer-chinese/SKILL.md?raw";
import aigcCheckSkillMd from "../../../../skills/aigc-check/SKILL.md?raw";

/** Project metadata folder (parity with CinyuVerse `.cinyuverse`). */
export const MINIMALIST_DIR = ".minimalist";

export function createProjectReadme(projectName: string): string {
    return [`# ${projectName}`, "", "Project created with Minimalist Canvas / 至简画布.", "", "- `canvas.json` — live canvas snapshot", "- `media/` — media blobs referenced by nodes", `- \`${MINIMALIST_DIR}/\` — writing constraints, characters, and project skills`, ""].join("\n");
}

export function createMinimalistAgentsMd(projectName: string): string {
    return [
        "# 项目创作规范",
        "",
        `本项目《${projectName}》是一个至简画布创作项目（小说 / 素材 / 分镜 / 媒体可同仓协作）。`,
        "所有 Agent 在操作本项目时应遵循以下约定：",
        "",
        "## 项目元数据",
        "",
        `- \`${MINIMALIST_DIR}/project.json\` — 项目信息`,
        `- \`${MINIMALIST_DIR}/writing-rules.md\` — 写作 / 风格约束`,
        `- \`${MINIMALIST_DIR}/characters/\` — 人物卡（一人一文件）`,
        `- \`${MINIMALIST_DIR}/skills/\` — 项目内 Skills`,
        "  - `humanizer-chinese`：中文去 AI 味改写",
        "  - `aigc-check`：朱雀 AIGC 检测契约",
        "",
        "## 画布",
        "",
        "- 根目录 `canvas.json` 是画布快照；生成媒体可备份到 `media/`",
        "- 分镜优先用 Script 节点；人物与素材引用尽量落到 `characters/` 与资产库",
        "",
        "## 注意事项",
        "",
        "- 不要覆盖用户已手改的 `.minimalist` 文件",
        "- 长文改写先走 humanizer / AIGC 检测，再批量进画布生成",
        "",
    ].join("\n");
}

export function createMinimalistProjectJson(projectName: string): string {
    return `${JSON.stringify(
        {
            name: projectName,
            app: "minimalist-canvas",
            createdWith: "Minimalist Canvas",
            version: 1,
        },
        null,
        2,
    )}\n`;
}

export function createMinimalistWritingRulesMd(): string {
    return [
        "# 写作约束",
        "",
        "## 总原则",
        "",
        "- 先服务故事推进与人物一致，再追求辞藻。",
        "- 避免空泛形容词堆砌与模板化「首先 / 其次 / 最后」。",
        "- 句长与信息密度要有起伏；保留必要毛边，但不要表演口语。",
        "",
        "## 人物",
        "",
        "- 人物设定写在 `.minimalist/characters/`，一人一个 Markdown 文件。",
        "- 对白与行为必须符合该人物的声口与弧光。",
        "",
        "## 与 Skills 的配合",
        "",
        "- 去 AI 味：`.minimalist/skills/humanizer-chinese/SKILL.md`",
        "- AIGC 检测：`.minimalist/skills/aigc-check/SKILL.md`",
        "",
    ].join("\n");
}

export function createCharacterReadme(): string {
    return ["# 人物", "", "在此目录为每位角色新建一个 `.md` 文件（建议文件名即角色名）。", "", "推荐小节：设定、声口、弧光、关系、禁忌。", ""].join("\n");
}

/** Files written under `{workspace}/.minimalist/` (relative paths → content). */
export function minimalistScaffoldFiles(projectName: string): Record<string, string> {
    return {
        "AGENTS.md": createMinimalistAgentsMd(projectName),
        "project.json": createMinimalistProjectJson(projectName),
        "writing-rules.md": createMinimalistWritingRulesMd(),
        "characters/README.md": createCharacterReadme(),
        "skills/humanizer-chinese/SKILL.md": humanizerSkillMd,
        "skills/aigc-check/SKILL.md": aigcCheckSkillMd,
    };
}

export const PROJECT_SKILL_SOURCES = ["humanizer-chinese", "aigc-check"] as const;
