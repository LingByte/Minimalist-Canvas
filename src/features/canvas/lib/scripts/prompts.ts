import type { EpisodeLength } from "./catalog-tags";

export const EPISODE_CHAR_BUDGET: Record<EpisodeLength, { max: number; minutes: string }> = {
    short: { max: 2200, minutes: "2-3" },
    medium: { max: 3500, minutes: "3-4" },
    long: { max: 5000, minutes: "5-7" },
};

export const EPISODE_BATCH_SIZE = 3;

const SCREENWRITER_SYSTEM =
    "你是资深短剧/漫剧编剧，熟悉竖屏短剧的工业化剧本规范。始终使用中文写作，只输出被要求的内容，不寒暄、不解释。";

const FORMAT_RULES = `【标准剧本格式】
- 纯文本输出，不使用任何 Markdown 符号（不要 #、**、-、> 等）
- 集标题独占一行：第N集 集名（集名不超过10个字）
- 场次标题独占一行：N-M 日/夜 内/外 场景名称
- 场次标题下一行列出出场人物：人物：甲、乙
- 动作描写以 △ 开头，独立成行，每条不超过 25 个字
- 台词格式：角色名（情绪/状态）：台词内容；内心独白用 角色名（OS）：，画外音用 角色名（VO）：
- 不写景别、机位、运镜等镜头语言`;

const DRAMA_CRAFT = `【创作要求】
- 对白驱动：台词占正文七成左右
- 开场即钩子：第1集第一场就进入冲突或悬念
- 每集至少一个小高潮
- 每集结尾停在悬念或反转处（断章）`;

export function screenwriterSystemPrompt(skillBlock = "") {
    return [SCREENWRITER_SYSTEM, skillBlock ? `\n# 选用技能\n${skillBlock}` : ""].filter(Boolean).join("\n");
}

export function outlinePrompt(input: {
    idea: string;
    style: string;
    audience: string;
    episodes: number;
    length: EpisodeLength;
    previousOutline?: string;
    instruction?: string;
}) {
    const previous = (input.previousOutline || "").trim();
    const instruction = (input.instruction || "").trim();
    const budget = EPISODE_CHAR_BUDGET[input.length];
    const task = previous
        ? `请在现有分集大纲基础上改写一部 ${input.episodes} 集短剧的分集大纲（Markdown）。`
        : `请根据创意策划一部 ${input.episodes} 集的短剧，输出可供编剧落笔的分集大纲（Markdown）。`;
    const extra = [
        previous ? `【现有大纲】\n${previous}` : "",
        instruction ? `【改写意见】\n${instruction}` : "",
    ]
        .filter(Boolean)
        .join("\n\n");

    return `${task}

【创意】
${input.idea}

【风格/类型】
${input.style || "由你根据创意判断"}

【目标受众】
${input.audience || "由你根据创意判断"}
${extra ? `\n${extra}\n` : ""}
【单集时长】约 ${budget.minutes} 分钟；每集大纲只安排能在约 ${budget.max} 字正文内拍完的事件量。

【输出结构】
# 剧名
**一句话梗概：** ……
**基调：** ……
## 主要人物
- 姓名｜身份｜核心欲望｜性格关键词｜人物弧光
## 主要场景
- 场景名｜质感｜作用
## 分集大纲
### 第1集 集名
- 剧情功能：开端 / 激励事件 / 冲突升级 / 两难抉择 / 高潮 / 回落 / 结局
- 剧情：2-4 句话
- 冲突/爽点：……
- 结尾钩子：……
（必须连续写满第1集到第${input.episodes}集）

${DRAMA_CRAFT}`;
}

export function episodesPrompt(input: {
    outline: string;
    style: string;
    from: number;
    to: number;
    total: number;
    length: EpisodeLength;
    previousTail: string;
}) {
    const budget = EPISODE_CHAR_BUDGET[input.length];
    return `请依据分集大纲，写出第${input.from}集到第${input.to}集的完整剧本正文（全剧共 ${input.total} 集）。

【分集大纲】
${input.outline}

【风格/类型】
${input.style || "沿用大纲基调"}
${input.previousTail ? `\n【上一集结尾（保持衔接，不要重复）】\n${input.previousTail}\n` : ""}
${FORMAT_RULES}

【篇幅】
- 每集时长约 ${budget.minutes} 分钟
- 每集正文不超过 ${budget.max} 字

${DRAMA_CRAFT}
- 每集严格完成大纲中该集的剧情、冲突与结尾钩子

只输出第${input.from}集到第${input.to}集的剧本正文，从“第${input.from}集”开始，集号连续，不要输出大纲或说明。`;
}

/** Pull `# 剧名` from an outline markdown block. */
export function titleFromOutline(outline: string) {
    const match = outline.match(/^#\s+(.+)$/m);
    if (!match) return "";
    return match[1]!.trim().replace(/[《》「」『』"']/g, "").slice(0, 24);
}
