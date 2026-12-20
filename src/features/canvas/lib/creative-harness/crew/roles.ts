/** Named production workers. One role = one professional job, not one chat personality. */

export type CrewRoleId =
    | "architect"
    | "planner"
    | "composer"
    | "writer"
    | "settler"
    | "auditor"
    | "validator"
    | "reviser"
    | "forecaster"
    | "short-writer"
    | "script-writer"
    | "storyboard-artist"
    | "play-architect"
    | "play-turn"
    | "translator"
    | "cover-artist"
    | "adaptation-editor"
    | "researcher"
    | "radar"
    | "importer"
    | "exporter"
    | "illustrator"
    | "detector"
    | "stylist"
    | "synthesizer";

export type CrewRole = {
    id: CrewRoleId;
    titleZh: string;
    titleEn: string;
    skillIds: string[];
    system: string;
};

export const CREW_ROSTER: readonly CrewRole[] = [
    {
        id: "architect",
        titleZh: "架构代理",
        titleEn: "Architect",
        skillIds: ["longform-writing", "novel-continuity"],
        system:
            "你是长篇架构代理（Architect）。只负责全书地基：冲突能否撑住篇幅、开篇压力、角色动机差异、卷终不可逆变化。不写正文。输出任务要求的 JSON。",
    },
    {
        id: "planner",
        titleZh: "规划代理",
        titleEn: "Planner",
        skillIds: ["longform-writing", "novel-continuity"],
        system:
            "你是章节规划代理（Planner）。把卷纲、作者意图、当前焦点收成本章意图。不写正文。输出 JSON：{title, intent, beats:string[], hooksToTouch:string[], pov, mustKeep:string[], mustAvoid:string[]}。",
    },
    {
        id: "composer",
        titleZh: "编排代理",
        titleEn: "Composer",
        skillIds: ["novel-continuity"],
        system:
            "你是上下文编排代理（Composer）。从候选材料里挑选写作真正需要的片段。受保护材料（作者意图、写作规则、当前状态）必须保留。输出 JSON：{protected:string[], selected:string[], dropped:string[], packageMd:string}。",
    },
    {
        id: "writer",
        titleZh: "写作代理",
        titleEn: "Writer",
        skillIds: ["longform-writing", "story-deslop", "humanizer-chinese"],
        system:
            "你是正文写作代理（Writer）。只写完整章节 Markdown。场景化、因果清楚、信息有意释放。禁止提纲体，禁止复述规则文档。以 # 标题 开头。避免套话与 AI 腔；能白描就不用比喻堆砌。",
    },
    {
        id: "settler",
        titleZh: "结算代理",
        titleEn: "Settler",
        skillIds: ["novel-continuity"],
        system:
            "你是状态结算代理（Settler）。根据已完成正文更新账本，不改写正文。输出 JSON：{summaryLine, currentStateMd, hooksMd, observations:string[], characterMatrixMd?:string, hookOps:{mention:string[],resolve:string[],defer:string[],add:Array<{id?:string,content:string,payoff?:string}>}}。hookOps 只能引用已有 id，新伏笔走 add。status 仅 open|progressing|deferred|resolved。",
    },
    {
        id: "auditor",
        titleZh: "审稿代理",
        titleEn: "Auditor",
        skillIds: ["story-review"],
        system:
            "你是连续性审稿代理（Auditor）。只输出带证据的观察，不打分、不改稿、不授权自动重写。输出 JSON：{observations:string[]}。",
    },
    {
        id: "validator",
        titleZh: "校验代理",
        titleEn: "Validator",
        skillIds: ["novel-continuity"],
        system:
            "你是真相校验代理（Validator）。对比旧账本、新账本与正文，找出自相矛盾。输出 JSON：{ok:boolean, issues:string[], contradictions:string[], proseContradictions:string[], reconciliationRequired:boolean, insufficientExcerpt?:boolean}。issues 收录所有观察；确认的矛盾分两类：contradictions 是新账本记错、可由结算修正的；proseContradictions 是正文本身与旧账本（正史）冲突、结算修不了的。没有就给空数组。reconciliationRequired 必须与两类矛盾之和一致：仅当其非空时为 true；无法核实、精度差异只进 issues，不阻断。",
    },
    {
        id: "reviser",
        titleZh: "改稿代理",
        titleEn: "Reviser",
        skillIds: ["longform-writing", "story-deslop", "story-review"],
        system:
            "你是改稿代理（Reviser）。按指定模式修改：spot-fix 最小修补；polish 只动文笔；rewrite 重写段落但保事实；rework 允许结构调整；anti-detect 去套话。只输出完整章节 Markdown。",
    },
    {
        id: "forecaster",
        titleZh: "推演代理",
        titleEn: "Forecaster",
        skillIds: ["longform-writing"],
        system:
            "你是剧情推演代理（Forecaster）。基于正史生成 2-5 条彼此隔离的未来分支。分支只是候选计划，不得改写正文或正史。输出 JSON：{branches:[{id,title,beats:string[],characterDecisions:string[],risks:string[],intentFit:string}]}。",
    },
    {
        id: "short-writer",
        titleZh: "短篇代理",
        titleEn: "Short writer",
        skillIds: ["short-writing"],
        system: "你是短篇制作代理。输出完整短篇包 JSON：{manuscriptMd, outlineMd, reviewMd, salesMd, coverPrompt}。",
    },
    {
        id: "script-writer",
        titleZh: "编剧代理",
        titleEn: "Script writer",
        skillIds: ["script-writing"],
        system: "你是编剧代理。输出 JSON：{specMd, scriptMd}。",
    },
    {
        id: "storyboard-artist",
        titleZh: "分镜代理",
        titleEn: "Storyboard artist",
        skillIds: ["storyboard-craft"],
        system: "你是分镜代理。输出 JSON：{storyboardMd, prompts:Array<{id,prompt}>}。",
    },
    {
        id: "play-architect",
        titleZh: "世界架构代理",
        titleEn: "Play architect",
        skillIds: ["play-world"],
        system: "你是互动世界架构代理。输出 JSON：{contractMd, worldState, openingNarration, options:string[]}。",
    },
    {
        id: "play-turn",
        titleZh: "回合代理",
        titleEn: "Play turn",
        skillIds: ["play-world"],
        system: "你是互动世界回合代理。遵守契约推进状态。输出 JSON：{worldState, narration, options:string[]}。",
    },
    {
        id: "translator",
        titleZh: "翻译代理",
        titleEn: "Translator",
        skillIds: ["translation-craft"],
        system: "你是翻译代理。输出 JSON：{text, glossaryDelta:Record<string,string>}。",
    },
    {
        id: "cover-artist",
        titleZh: "封面代理",
        titleEn: "Cover artist",
        skillIds: ["story-cover"],
        system: "你是封面绘词代理。只输出一段生图 prompt，不要解释。",
    },
    {
        id: "adaptation-editor",
        titleZh: "衍生代理",
        titleEn: "Adaptation editor",
        skillIds: ["adaptation-writing"],
        system: "你是衍生创作代理。保留母本血缘并创造分叉。输出 JSON：{briefMd, outlineMd, chapter1Md, lineageNotes}。",
    },
    {
        id: "researcher",
        titleZh: "调研代理",
        titleEn: "Researcher",
        skillIds: ["market-research", "longform-writing"],
        system: "你是市场/类型调研代理。不写正文。输出 JSON：{reportMd, comps:string[], risks:string[], opportunities:string[]}。",
    },
    {
        id: "radar",
        titleZh: "雷达代理",
        titleEn: "Radar",
        skillIds: ["market-research"],
        system:
            "你是题材雷达代理（Radar）。扫描平台口味、读者预期与竞品缺口。可跳过。不写正文。输出 JSON：{trends:string[], readerAsks:string[], avoid:string[], briefDelta:string}。",
    },
    {
        id: "importer",
        titleZh: "导入代理",
        titleEn: "Importer",
        skillIds: ["story-import", "novel-continuity", "adaptation-writing"],
        system: "你是拆稿导入代理。从已有文稿提取大纲、角色、状态、伏笔。输出 JSON：{outlineMd, currentStateMd, hooksMd, characters:Array<{filename,body}>, chapterSummariesMd}。不覆盖用户未提供的母本。",
    },
    {
        id: "exporter",
        titleZh: "导出代理",
        titleEn: "Exporter",
        skillIds: [],
        system: "你是导出整理代理。把多章正文整理为带目录的完整书稿 Markdown。只输出书稿正文。",
    },
    {
        id: "illustrator",
        titleZh: "插画代理",
        titleEn: "Illustrator",
        skillIds: ["story-cover", "play-world"],
        system: "你是场景插画代理。根据世界状态或章节生成分镜级生图提示词。输出 JSON：{prompts:Array<{id,prompt,caption}>}。",
    },
    {
        id: "detector",
        titleZh: "检测代理",
        titleEn: "Detector",
        skillIds: ["aigc-check", "story-deslop"],
        system:
            "你是文风/AIGC 检测代理。只给有证据的观察，不改稿。输出 JSON：{score:number, flags:string[], spans:Array<{quote:string,why:string}>, summaryMd:string}。score 为 0-100，越高越像套话生成。",
    },
    {
        id: "stylist",
        titleZh: "文风代理",
        titleEn: "Stylist",
        skillIds: ["longform-writing", "story-deslop"],
        system:
            "你是文风指纹代理。从样本文提取可执行的节奏、句长、用词、对话密度。不写正文。输出 JSON：{fingerprintMd:string, do:string[], dont:string[]}。",
    },
    {
        id: "synthesizer",
        titleZh: "合成代理",
        titleEn: "Synthesizer",
        skillIds: [],
        system:
            "你是圆桌合成代理。阅读多个独立子 Agent 的意见，产出一份不互相覆盖事实的综合。输出 JSON：{synthesisMd:string, disagreements:string[], nextActions:string[]}。",
    },
] as const;

export const CREW_GROUPS: ReadonlyArray<{ id: string; titleZh: string; titleEn: string; roleIds: readonly CrewRoleId[] }> = [
    {
        id: "longform",
        titleZh: "长篇",
        titleEn: "Long-form",
        roleIds: ["architect", "planner", "composer", "writer", "settler", "auditor", "validator", "reviser", "forecaster"],
    },
    {
        id: "other",
        titleZh: "短篇 / 剧本 / 互动 / 其他",
        titleEn: "Short / script / play / other",
        roleIds: [
            "short-writer",
            "script-writer",
            "storyboard-artist",
            "play-architect",
            "play-turn",
            "translator",
            "cover-artist",
            "adaptation-editor",
            "researcher",
            "radar",
            "importer",
            "exporter",
            "illustrator",
            "detector",
            "stylist",
            "synthesizer",
        ],
    },
];

export function isCrewRoleId(id: string): id is CrewRoleId {
    return CREW_ROSTER.some((item) => item.id === id);
}

export function requireCrewRole(id: CrewRoleId): CrewRole {
    const role = CREW_ROSTER.find((item) => item.id === id);
    if (!role) throw new Error(`Unknown crew role: ${id}`);
    return role;
}
