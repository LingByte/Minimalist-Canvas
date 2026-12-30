/** Canvas-runtime playbooks prepended to novel-adaptation skills. */

const SHARED = `## 在至简画布中

- 打开项目后，技能包会解压到 \`.minimalist/skills/<name>/\`。把 \`{baseDir}\` 当成这个目录。
- 内置助手不能自动执行 Node。先按步骤把 JSON / Markdown 写进工作区；有终端时再跑 validate / render / selftest。
- 没有脚本输出时，不要声称质量门已通过，也不要假装报告已经渲染。
- 先读 \`references/\` 和 \`examples/\`，按 schema 写字段，不要凭空发明结构。
- 改编产物默认放到 \`adapt/<书名>/\`；用户指定了目录就用用户的。`;

const PLAYBOOKS: Record<string, string> = {
    "novel-outline": `${SHARED.replace("<name>", "novel-outline")}

管线位置：改编第 1 步，下游是 \`novel-characters\`。
输入优先用小说库章节、用户粘贴的原文或已有大纲；禁止只凭书名脑补。
必问总集数、单集时长和题材。交付 \`outline.json\` 与可读 Markdown。`,
    "novel-characters": `${SHARED.replace("<name>", "novel-characters")}

管线位置：改编第 2 步。有 \`outline.json\` 就按它的人物清单 seed，不要重拆一遍谁重要。
本步只产画像、形象提示词、音色提示词和设定图版面，不出图。真出图交给 \`character-refs\` 或画布生图。`,
    "character-refs": `${SHARED.replace("<name>", "character-refs")}

管线位置：改编第 3 步，负责真出角色参考图。
画布内优先用画布 image 节点出图。\`workbench_image_generate\` 如需使用，只在后台生成并等到成功或失败，不要跳转页面。只有用户明确提供 ComfyUI / OpenAI / 自定义命令时，才走本包脚本的对应适配器。
先把角色描述拆成字段并给用户确认，再出正面全身锚点；锚点确认前不要出派生视图。
\`novel-characters\` 已经给出提示词时，把它当输入，不要另起一套人设。`,
    "novel-art": `${SHARED.replace("<name>", "novel-art")}

管线位置：改编第 4 步。有 \`outline.json\` 就按场景清单 seed。
只交付场景 / 道具设定和空景提示词。用户要看图时，用画布或制作台生图，参考图里不要混入角色。`,
    "novel-script": `${SHARED.replace("<name>", "novel-script")}

管线位置：改编第 5 步。\`outline.json\` 是直接上游；默认一批最多 3 集。
只写场次、动作节拍和带说话人的台词，不分镜、不写视频提示词。`,
    "novel-staging": `${SHARED.replace("<name>", "novel-staging")}

管线位置：改编第 6 步。硬前提是 \`script.json\`；尽量带上 \`art.json\` 和场景图。
只排每场开场那一刻的站位和走位句，分镜第一段照抄。没有场景图时标明这是草稿。`,
    "novel-storyboard": `${SHARED.replace("<name>", "novel-storyboard")}

管线位置：改编第 7 步。\`script.json\` 是硬前提。
按段 → 分镜 → 分镜图写；默认画幅 \`16:9\`，竖屏短剧用 \`9:16\`。
有站位稿时，每场第一段照抄开场走位句。用户要落画布时，把分镜写入 Script 节点的 storyboard，而不是一堆散落文本。`,
    "novel-continuity": `${SHARED.replace("<name>", "novel-continuity")}

管线位置：长篇回写，不替代改编七步。
写章走 \`.minimalist\` 真源结算。若要把改编里的人物、场景、伏笔留在长篇项目里，回写角色卡、状态和伏笔池，不要只留在对话中。`,
};

const OVERLAY_MARK = "## 在至简画布中";

export function canvasSkillPlaybook(skillName: string) {
    return PLAYBOOKS[skillName] || "";
}

export function applyCanvasSkillOverlay<T extends { name: string; instructions: string }>(skill: T): T {
    const playbook = canvasSkillPlaybook(skill.name);
    if (!playbook) return skill;
    if (skill.instructions.includes(OVERLAY_MARK)) return skill;
    return { ...skill, instructions: `${playbook}\n\n${skill.instructions.trim()}` };
}
