import humanizerSkillMd from "../../../../skills/humanizer-chinese/SKILL.md?raw";
import aigcCheckSkillMd from "../../../../skills/aigc-check/SKILL.md?raw";
import novelContinuitySkillMd from "../../../../skills/novel-continuity/SKILL.md?raw";
import novelContinuityStateRef from "../../../../skills/novel-continuity/references/state-projection.md?raw";
import novelContinuityHookRef from "../../../../skills/novel-continuity/references/hook-ledger.md?raw";
import novelContinuityVolumeRef from "../../../../skills/novel-continuity/references/volume-and-roster.md?raw";

/** Project metadata folder (parity with CinyuVerse `.cinyuverse`). */
export const MINIMALIST_DIR = ".minimalist";

export type ProjectKind = "novel" | "video";

export const STYLE_RHYTHM_RULES = [
    "单句成段（短句独立成段）全章不超过 6 处；开头 500 字内与悬念揭示、反转段落中一处也不许有",
    "「不X，不Y，不Z」式三项排比每章不超过 2 处",
    "明喻（像/仿佛/如同/宛如/好似）每千字不超过 3 个，能用白描就不用比喻，揭示、反转节点一律白描",
    "段落长度要有起伏，长段与短段并存，不要全文段落长度雷同",
    "各节结尾不刻意压短句「金句」，允许平实收尾",
    "章节开头 500 字内禁用一切比喻和排比，用平实叙述开场",
    "悬念揭示、反转等关键节点必须用连贯长句叙述，禁止单句成段堆叠",
] as const;

export function createProjectReadme(projectName: string, kind: ProjectKind): string {
    if (kind === "novel") {
        return [
            `# ${projectName}`,
            "",
            "Novel project created with Minimalist Canvas / 至简画布.",
            "",
            "- `chapters/` — chapter drafts (`chapter-NN.md`)",
            "- `canvas.json` — optional storyboard / visual canvas snapshot",
            "- `media/` — media blobs",
            `- \`${MINIMALIST_DIR}/\` — novel truth files (volumes, characters, state, skills)`,
            "",
            "Agent continuity rules live in `.minimalist/AGENTS.md` and `.minimalist/skills/novel-continuity/`.",
            "",
        ].join("\n");
    }
    return [
        `# ${projectName}`,
        "",
        "Video project created with Minimalist Canvas / 至简画布.",
        "",
        "- `canvas.json` — live canvas / storyboard snapshot",
        "- `media/` — generated clips and reference media",
        `- \`${MINIMALIST_DIR}/\` — video production constraints, cast, and skills`,
        "",
    ].join("\n");
}

function createNovelAgentsMd(projectName: string): string {
    return [
        "# 小说创作规范",
        "",
        `本项目《${projectName}》是一个 AI 辅助小说创作项目。`,
        "所有 Agent 在操作本项目时应遵循以下规范：",
        "",
        "## 真源文件（唯一真相，禁止只存对话记忆）",
        "",
        `| 路径 | 职责 |`,
        `| --- | --- |`,
        `| \`${MINIMALIST_DIR}/project.json\` | 书名、题材、作者、目标字数 |`,
        `| \`${MINIMALIST_DIR}/volumes/\` | **卷纲**（一卷一文件，章意图与细纲） |`,
        `| \`${MINIMALIST_DIR}/outline.md\` | 全书总览索引（指向各卷） |`,
        `| \`${MINIMALIST_DIR}/characters/\` | **角色卡**（一人一 .md） |`,
        `| \`${MINIMALIST_DIR}/current-state.md\` | **当前世界状态**（写章前后必读写） |`,
        `| \`${MINIMALIST_DIR}/hooks.md\` | 伏笔池（open / progressing / resolved） |`,
        `| \`${MINIMALIST_DIR}/chapter-summaries.md\` | 章节摘要滚动窗口 |`,
        `| \`${MINIMALIST_DIR}/world-view.md\` | 世界观 |`,
        `| \`${MINIMALIST_DIR}/writing-rules.md\` | 写作规则、禁词、节奏 |`,
        `| \`${MINIMALIST_DIR}/style-sample.md\` | 文风样本 |`,
        `| \`${MINIMALIST_DIR}/story-graph.json\` | 故事节拍图 |`,
        `| \`${MINIMALIST_DIR}/skills/\` | humanizer-chinese / aigc-check / novel-continuity |`,
        "",
        "## 创作流程",
        "",
        "1. **初始化**：补齐卷纲、角色卡、写作规则（落盘，不靠聊天记忆）",
        "2. **规划章节**：读 `volumes/` + `current-state.md` + 近章摘要，写清本章意图",
        "3. **撰写章节**：读相关角色卡与伏笔，正文写入 `chapters/chapter-NN.md`",
        "4. **审校**：人物弧光、伏笔、时间线、节奏、禁词",
        "5. **修订**：按审校改正文",
        "6. **结算**：更新 `chapter-summaries.md`、`current-state.md`、`hooks.md`（必要时角色卡）",
        "",
        "## Skills",
        "",
        `- 连续性账本：\`${MINIMALIST_DIR}/skills/novel-continuity/SKILL.md\`（写章强制遵循）`,
        `- 去 AI 味：\`${MINIMALIST_DIR}/skills/humanizer-chinese/SKILL.md\``,
        `- AIGC 检测：\`${MINIMALIST_DIR}/skills/aigc-check/SKILL.md\``,
        "",
        "## 注意事项",
        "",
        "- 卷纲 / 角色 / 状态以磁盘文件为准；对话里说过但未落盘的设定不算数",
        `- 禁词见 \`${MINIMALIST_DIR}/writing-rules.md\``,
        `- 文风参考 \`${MINIMALIST_DIR}/style-sample.md\``,
        "",
    ].join("\n");
}

function createVideoAgentsMd(projectName: string): string {
    return [
        "# 视频创作规范",
        "",
        `本项目《${projectName}》是一个至简画布视频 / 分镜创作项目。`,
        "所有 Agent 在操作本项目时应遵循以下约定：",
        "",
        "## 项目元数据",
        "",
        `- \`${MINIMALIST_DIR}/project.json\` — 项目信息（片种、时长、画幅）`,
        `- \`${MINIMALIST_DIR}/brief.md\` — 创意 brief / 目标受众`,
        `- \`${MINIMALIST_DIR}/storyboard.md\` — 分镜大纲`,
        `- \`${MINIMALIST_DIR}/shot-list.md\` — 镜号表`,
        `- \`${MINIMALIST_DIR}/style-guide.md\` — 视觉风格与禁用项`,
        `- \`${MINIMALIST_DIR}/characters/\` — 出镜角色 / 形象卡`,
        `- \`${MINIMALIST_DIR}/skills/\` — 项目 Skills`,
        "",
        "## 画布",
        "",
        "- 根目录 `canvas.json` 是画布快照；生成媒体备份到 `media/`",
        "- 分镜优先用 Script 节点；成片链路用 Image / Video / Audio 节点",
        "",
        "## 注意事项",
        "",
        "- 不要覆盖用户已手改的 `.minimalist` 文件",
        "- 生成前先对齐 brief、镜号与角色卡",
        "",
    ].join("\n");
}

function createNovelProjectJson(projectName: string): string {
    const now = new Date().toISOString();
    return `${JSON.stringify(
        {
            kind: "novel",
            bookName: projectName,
            name: projectName,
            app: "minimalist-canvas",
            createdWith: "Minimalist Canvas",
            genre: "",
            tags: [],
            author: "",
            status: "draft",
            worldView: "",
            style: "",
            styleSample: "",
            targetWords: 0,
            version: 1,
            createdAt: now,
            updatedAt: now,
        },
        null,
        2,
    )}\n`;
}

function createVideoProjectJson(projectName: string): string {
    const now = new Date().toISOString();
    return `${JSON.stringify(
        {
            kind: "video",
            name: projectName,
            app: "minimalist-canvas",
            createdWith: "Minimalist Canvas",
            format: "",
            aspectRatio: "16:9",
            targetDurationSec: 0,
            status: "draft",
            version: 1,
            createdAt: now,
            updatedAt: now,
        },
        null,
        2,
    )}\n`;
}

function createNovelWritingRulesMd(): string {
    return [
        "# 写作规则",
        "",
        "## 叙事基调",
        "（如：轻松幽默 / 沉郁厚重 / 冷峻克制）",
        "",
        "## 视角",
        "（如：第三人称限知 / 第一人称 / 多视角）",
        "",
        "## 禁词表",
        "（列出需要避免的词汇，每行一个）",
        "",
        "## 标点",
        "",
        "- 人物对白一律用中文双引号 “ ”；禁止用「 」包对话",
        "- 「 」只用于强调、专名、禁词列举等非对白用途；正文说话内容不得出现「 」",
        "",
        "## 文风节奏",
        "",
        "以下量化阈值用于压低 AI 生成痕迹，撰写与审校都会按此计数，可按题材微调：",
        "",
        ...STYLE_RHYTHM_RULES.map((rule) => `- ${rule}`),
        "",
        "## 与 Skills 的配合",
        "",
        `- 连续性：\`${MINIMALIST_DIR}/skills/novel-continuity/SKILL.md\``,
        `- 去 AI 味：\`${MINIMALIST_DIR}/skills/humanizer-chinese/SKILL.md\``,
        `- AIGC 检测：\`${MINIMALIST_DIR}/skills/aigc-check/SKILL.md\``,
        "",
    ].join("\n");
}

function createVideoStyleGuideMd(): string {
    return [
        "# 视觉风格指南",
        "",
        "## 画幅与调色",
        "（如：16:9 / 电影感青橙 / 高对比黑白）",
        "",
        "## 镜头语言",
        "（如：手持纪实 / 稳定器跟拍 / 强推特写）",
        "",
        "## 禁用",
        "（列出不要出现的画面元素）",
        "",
    ].join("\n");
}

function createCharacterReadme(kind: ProjectKind): string {
    if (kind === "novel") {
        return [
            "# 人物（真源）",
            "",
            "一人一文件；文件名建议用角色名拼音或英文 slug。",
            "Agent 写章前必须读取本章出场角色卡，人设变化后必须回写。",
            "",
            "模板见 `_template.md`。",
            "",
        ].join("\n");
    }
    return ["# 出镜角色 / 形象", "", "一人一文件。建议包含：外形、服装、声口、分镜可用参考图路径。", ""].join("\n");
}

const NOVEL_CHARACTER_TEMPLATE_MD = [
    "# 角色名",
    "",
    "## 设定",
    "- 身份：",
    "- 外貌：",
    "- 能力 / 资源：",
    "",
    "## 声口",
    "（语速、口头禅、禁忌说法）",
    "",
    "## 弧光",
    "| 阶段 | 欲望 | 障碍 | 转变 |",
    "| --- | --- | --- | --- |",
    "| 开篇 |  |  |  |",
    "",
    "## 关系",
    "| 对象 | 关系 | 张力 |",
    "| --- | --- | --- |",
    "",
    "## 禁忌",
    "- ",
    "",
    "## 当前快照",
    "- 位置：",
    "- 知情范围：",
    "- 持有物：",
    "",
].join("\n");

const NOVEL_VOLUME_01_MD = [
    "# 第1卷 · （卷名）",
    "",
    "## 卷目标",
    "（本卷要解决的核心冲突 / 主角到达的新状态）",
    "",
    "## 章表",
    "",
    "| 章号 | 标题 | 意图 | 出场 | 状态 |",
    "| --- | --- | --- | --- | --- |",
    "| 1 | （待定） | 建立日常与缺口 |  | planned |",
    "",
    "## 细纲",
    "",
    "### 第1章",
    "- 事件：",
    "- 节拍：",
    "- 章末钩子：",
    "",
].join("\n");

const NOVEL_OUTLINE_MD = [
    "# 全书大纲索引",
    "",
    "详细卷纲在 `volumes/`（一卷一文件）。本文件只做总览。",
    "",
    "## 卷目录",
    "",
    "| 卷 | 文件 | 目标 | 状态 |",
    "| --- | --- | --- | --- |",
    "| 1 | `volumes/volume-01.md` | （填写） | drafting |",
    "",
    "## 全书一句话",
    "",
    "（protagonist + want + obstacle + stakes）",
    "",
].join("\n");

const NOVEL_WORLD_VIEW_MD = ["# 世界观", "", "（描述故事发生的世界背景、核心设定、力量体系等）", ""].join("\n");
const NOVEL_HOOKS_MD = [
    "# 伏笔池",
    "",
    "状态枚举：`open` | `progressing` | `resolved`。写章前后由 novel-continuity Skill 维护。",
    "",
    "| hook_id | 起始章节 | 类型 | 状态 | 预期回收 | 备注 |",
    "| --- | --- | --- | --- | --- | --- |",
    "",
].join("\n");
const NOVEL_CURRENT_STATE_MD = [
    "# 当前世界状态（真源）",
    "",
    "每章写作前读取；写作后必须结算更新。字段可按题材增删，但改动要带来源章节。",
    "",
    "## 时间线",
    "",
    "| 字段 | 值 | 章节 |",
    "| --- | --- | --- |",
    "| 故事内日期 |  |  |",
    "| 距开篇天数 |  |  |",
    "",
    "## 角色位置 / 知情",
    "",
    "| 角色 | 位置 | 知情要点 | 章节 |",
    "| --- | --- | --- | --- |",
    "",
    "## 物资 / 资源",
    "",
    "| 物品 | 持有者 | 数量 | 章节 |",
    "| --- | --- | --- | --- |",
    "",
    "## 关系张力",
    "",
    "| A | B | 关系 | 备注 | 章节 |",
    "| --- | --- | --- | --- | --- |",
    "",
    "## 开放冲突",
    "",
    "- ",
    "",
].join("\n");
const NOVEL_CHAPTER_SUMMARIES_MD = [
    "# 章节摘要",
    "",
    "每章完成后追加。建议保留最近 8–12 章全文，更早可压缩为卷级摘要。",
    "",
    "格式：",
    "",
    "```markdown",
    "## 第N章 — 标题",
    "- 摘要：",
    "- 出场：",
    "- 状态变化：",
    "- 伏笔：",
    "```",
    "",
].join("\n");
const NOVEL_STYLE_SAMPLE_MD = ["# 文风样本", "", "（粘贴一段能代表目标文风的文字，Agent 撰写时会参考）", ""].join("\n");
const NOVEL_STORY_GRAPH_JSON = `${JSON.stringify(
    {
        beats: [
            {
                id: "beat-001",
                title: "故事开端",
                description: "主角的日常世界，引出核心矛盾",
                beat_type: "plot_point",
                chapter_hint: 1,
                status: "planned",
                characters: [],
                hooks: [],
                volume: 1,
                arc: "第一幕",
                sort_order: 0,
            },
        ],
        edges: [],
    },
    null,
    2,
)}\n`;

const VIDEO_BRIEF_MD = ["# 创意 Brief", "", "## 目标", "", "（一句话说明这部片子要达成什么）", "", "## 受众", "", "（谁会看、在哪里看）", "", "## 情绪关键词", "", "（3–5 个词）", ""].join("\n");
const VIDEO_STORYBOARD_MD = ["# 分镜大纲", "", "| 镜号 | 画面 | 旁白/对白 | 时长 |", "| --- | --- | --- | --- |", "| 1 |  |  |  |", ""].join("\n");
const VIDEO_SHOT_LIST_MD = ["# 镜号表", "", "| 镜号 | 景别 | 运镜 | 备注 |", "| --- | --- | --- | --- |", ""].join("\n");

export const MINIMALIST_ENV_EXAMPLE = [
    "# 复制为 .env 并填入真实密钥（.env 已被 .gitignore 忽略）",
    "# 创建入口：https://console.cloud.tencent.com/edgeone/makers → API Key 管理",
    `# 用途见 ${MINIMALIST_DIR}/skills/aigc-check/SKILL.md`,
    "ZHUQUE_API_KEY=",
    "",
].join("\n");

/** Empty dirs created under workspace root (relative). */
export function workspaceScaffoldDirs(kind: ProjectKind): string[] {
    if (kind === "novel") {
        return [
            "chapters",
            "media",
            `${MINIMALIST_DIR}/characters`,
            `${MINIMALIST_DIR}/volumes`,
            `${MINIMALIST_DIR}/aigc`,
            `${MINIMALIST_DIR}/skills/humanizer-chinese`,
            `${MINIMALIST_DIR}/skills/aigc-check`,
            `${MINIMALIST_DIR}/skills/novel-continuity`,
        ];
    }
    return [
        "media",
        `${MINIMALIST_DIR}/characters`,
        `${MINIMALIST_DIR}/skills/humanizer-chinese`,
        `${MINIMALIST_DIR}/skills/aigc-check`,
    ];
}

/** Root-level files (outside `.minimalist/`). */
export function workspaceRootScaffoldFiles(projectName: string, kind: ProjectKind): Record<string, string> {
    const files: Record<string, string> = {
        "README.md": createProjectReadme(projectName, kind),
        ".env.example": MINIMALIST_ENV_EXAMPLE,
        ".gitignore": ["# Local secrets", ".env", "", "# OS", ".DS_Store", "Thumbs.db", ""].join("\n"),
    };
    if (kind === "novel") {
        files["chapters/.gitkeep"] = "";
    }
    return files;
}

/** Files written under `{workspace}/.minimalist/` (relative paths → content). */
export function minimalistScaffoldFiles(projectName: string, kind: ProjectKind = "novel"): Record<string, string> {
    const sharedSkills = {
        "skills/humanizer-chinese/SKILL.md": humanizerSkillMd,
        "skills/aigc-check/SKILL.md": aigcCheckSkillMd,
        "characters/README.md": createCharacterReadme(kind),
    } as const;

    if (kind === "video") {
        return {
            "AGENTS.md": createVideoAgentsMd(projectName),
            "project.json": createVideoProjectJson(projectName),
            "brief.md": VIDEO_BRIEF_MD,
            "storyboard.md": VIDEO_STORYBOARD_MD,
            "shot-list.md": VIDEO_SHOT_LIST_MD,
            "style-guide.md": createVideoStyleGuideMd(),
            ...sharedSkills,
        };
    }

    return {
        "AGENTS.md": createNovelAgentsMd(projectName),
        "project.json": createNovelProjectJson(projectName),
        "world-view.md": NOVEL_WORLD_VIEW_MD,
        "outline.md": NOVEL_OUTLINE_MD,
        "volumes/volume-01.md": NOVEL_VOLUME_01_MD,
        "writing-rules.md": createNovelWritingRulesMd(),
        "hooks.md": NOVEL_HOOKS_MD,
        "current-state.md": NOVEL_CURRENT_STATE_MD,
        "chapter-summaries.md": NOVEL_CHAPTER_SUMMARIES_MD,
        "style-sample.md": NOVEL_STYLE_SAMPLE_MD,
        "story-graph.json": NOVEL_STORY_GRAPH_JSON,
        "characters/_template.md": NOVEL_CHARACTER_TEMPLATE_MD,
        // Do not scaffold `.minimalist/**/.gitkeep`: Tauri fs scope with
        // require_literal_leading_dot rejects nested dotfiles under a hidden
        // dir and aborts the rest of the write loop (skills never land).
        "skills/novel-continuity/SKILL.md": novelContinuitySkillMd,
        "skills/novel-continuity/references/state-projection.md": novelContinuityStateRef,
        "skills/novel-continuity/references/hook-ledger.md": novelContinuityHookRef,
        "skills/novel-continuity/references/volume-and-roster.md": novelContinuityVolumeRef,
        ...sharedSkills,
    };
}

export const PROJECT_SKILL_SOURCES = ["humanizer-chinese", "aigc-check", "novel-continuity"] as const;
