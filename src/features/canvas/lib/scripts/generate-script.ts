import type { BuiltinSkill } from "@canvas/lib/agent/builtin-skills";
import { buildGenerationConfig } from "@canvas/lib/canvas/canvas-generation-helpers";
import { requestImageQuestion, type AiTextMessage } from "@canvas/services/api/image";
import type { AiConfig } from "@canvas/stores/use-config-store";

import type { EpisodeLength } from "./catalog-tags";
import { episodeTail, highestEpisodeNumber } from "./episode-parse";
import { adaptEpisodesPrompt, adaptOutlinePrompt, episodesPrompt, outlinePrompt, screenwriterSystemPrompt } from "./prompts";
import type { ScriptAiMode, ScriptRecord, ScriptWorkspace } from "./types";

export type LlmTextInput = {
    config: AiConfig;
    model: string;
    skills?: BuiltinSkill[];
    signal?: AbortSignal;
    onDelta?: (text: string) => void;
};

function skillSystemBlock(skills: BuiltinSkill[]) {
    if (!skills.length) return "";
    return skills
        .map((skill) => {
            const body = skill.instructions.trim();
            const clipped = body.length > 8000 ? `${body.slice(0, 8000)}…` : body;
            return `## Skill: ${skill.name}\n${skill.description ? `${skill.description}\n\n` : ""}${clipped}`;
        })
        .join("\n\n");
}

async function askText(input: LlmTextInput & { system: string; user: string }) {
    if (!input.model.trim()) throw new Error("model required");
    const config = buildGenerationConfig({ ...input.config, textModel: input.model, model: input.model }, undefined, "text");
    const messages: AiTextMessage[] = [
        { role: "system", content: input.system },
        { role: "user", content: input.user },
    ];
    return requestImageQuestion(config, messages, (delta) => input.onDelta?.(delta), { signal: input.signal });
}

export async function generateScriptOutline(input: LlmTextInput & {
    workspace: ScriptWorkspace;
    previousOutline?: string;
    instruction?: string;
}) {
    const length = (input.workspace.episodeLength || "short") as EpisodeLength;
    const episodes = input.workspace.episodes || 24;
    const skillBlock = skillSystemBlock(input.skills || []);
    return askText({
        ...input,
        system: screenwriterSystemPrompt(skillBlock),
        user: outlinePrompt({
            idea: input.workspace.idea || "",
            style: input.workspace.style || "",
            audience: input.workspace.audience || "",
            episodes,
            length,
            previousOutline: input.previousOutline,
            instruction: input.instruction,
        }),
    });
}

export async function generateAdaptOutline(input: LlmTextInput & {
    workspace: ScriptWorkspace;
    title: string;
    excerpt: string;
    previousOutline?: string;
    instruction?: string;
}) {
    const length = (input.workspace.episodeLength || "long") as EpisodeLength;
    const episodes = input.workspace.episodes || 60;
    const skillBlock = skillSystemBlock(input.skills || []);
    return askText({
        ...input,
        system: screenwriterSystemPrompt(skillBlock),
        user: adaptOutlinePrompt({
            title: input.title,
            excerpt: input.excerpt,
            genre: input.workspace.theme || input.workspace.style || "",
            episodes,
            length,
            adaptationMode: input.workspace.adaptationMode,
            previousOutline: input.previousOutline,
            instruction: input.instruction,
        }),
    });
}

export async function generateAdaptEpisodeBatch(input: LlmTextInput & {
    workspace: ScriptWorkspace;
    outline: string;
    excerpt: string;
    from: number;
    to: number;
    existingContent?: string;
}) {
    const length = (input.workspace.episodeLength || "long") as EpisodeLength;
    const total = input.workspace.episodes || 60;
    const skillBlock = skillSystemBlock(input.skills || []);
    const previousTail = input.from > 1 ? episodeTail(input.existingContent || "", 900) : "";
    return askText({
        ...input,
        system: screenwriterSystemPrompt(skillBlock),
        user: adaptEpisodesPrompt({
            outline: input.outline,
            excerpt: input.excerpt,
            style: input.workspace.style || input.workspace.theme || "",
            from: input.from,
            to: input.to,
            total,
            length,
            previousTail,
        }),
    });
}

export async function generateScriptEpisodeBatch(input: LlmTextInput & {
    workspace: ScriptWorkspace;
    outline: string;
    from: number;
    to: number;
    existingContent?: string;
}) {
    const length = (input.workspace.episodeLength || "short") as EpisodeLength;
    const total = input.workspace.episodes || 24;
    const skillBlock = skillSystemBlock(input.skills || []);
    const previousTail = input.from > 1 ? episodeTail(input.existingContent || "", 900) : "";
    return askText({
        ...input,
        system: screenwriterSystemPrompt(skillBlock),
        user: episodesPrompt({
            outline: input.outline,
            style: input.workspace.style || "",
            from: input.from,
            to: input.to,
            total,
            length,
            previousTail,
        }),
    });
}

export type GenerateScriptInput = {
    config: AiConfig;
    model: string;
    mode: ScriptAiMode;
    instruction: string;
    skills: BuiltinSkill[];
    script: Pick<ScriptRecord, "title" | "content" | "workspace"> & { source?: ScriptRecord["source"] };
    signal?: AbortSignal;
    onDelta?: (text: string) => void;
};

function workspaceBrief(workspace?: ScriptWorkspace) {
    if (!workspace) return "";
    return [
        workspace.idea ? `设定：\n${workspace.idea}` : "",
        workspace.style ? `风格：${workspace.style}` : "",
        workspace.episodeLength ? `篇幅：${workspace.episodeLength}` : "",
        workspace.episodes ? `目标集数：约 ${workspace.episodes} 集` : "",
        workspace.outline ? `大纲摘要：\n${workspace.outline.slice(0, 4000)}` : "",
    ]
        .filter(Boolean)
        .join("\n");
}

function buildContinueOrRevisePrompt(input: GenerateScriptInput) {
    const { mode, instruction, script } = input;
    const title = script.title.trim();
    const existing = script.content.trim();
    const extra = instruction.trim();
    const brief = workspaceBrief(script.workspace);
    const header = [title ? `当前标题：${title}` : "", brief, extra ? `额外要求：${extra}` : ""].filter(Boolean).join("\n");

    if (mode === "continue") {
        return [
            "请在现有剧本基础上续写后续集数（保持人物与风格一致）。",
            header,
            existing ? `\n# 已有正文\n${existing.slice(-12000)}` : "（当前正文为空，请从开场写起）",
            "\n# 输出\n只输出续写部分（不要重复粘贴前文），从下一集「第N集」开始。",
        ].join("\n");
    }

    return [
        "请润色并修订现有剧本：保留故事核心，改善节奏、对白与场景可读性。",
        header,
        existing ? `\n# 待修订正文\n${existing.slice(0, 20000)}` : "（正文为空，请根据创意新写一版）",
        "\n# 输出\n输出完整修订后的剧本。",
    ].join("\n");
}

/** Continue / revise / next-batch helper used by the AI produce modal. */
export async function generateScriptText(input: GenerateScriptInput): Promise<string> {
    if (input.mode === "generate" && isAdaptScript(input.script)) {
        const excerpt = input.script.workspace?.referenceExcerpt?.trim() || input.script.workspace?.idea || "";
        const outline = input.script.workspace?.outline?.trim() || "";
        if (!hasAdaptOutline(outline)) {
            return generateAdaptOutline({
                config: input.config,
                model: input.model,
                skills: input.skills,
                signal: input.signal,
                onDelta: input.onDelta,
                workspace: input.script.workspace || {},
                title: input.script.workspace?.referenceBookTitle || input.script.title,
                excerpt: excerpt || input.instruction || input.script.title,
                previousOutline: outline,
                instruction: input.instruction,
            });
        }
        const highest = highestEpisodeNumber(input.script.content || "");
        const total = input.script.workspace?.episodes || 60;
        const from = highest + 1;
        if (from > total) throw new Error("all planned episodes already written");
        const to = Math.min(total, from + 2);
        return generateAdaptEpisodeBatch({
            config: input.config,
            model: input.model,
            skills: input.skills,
            signal: input.signal,
            onDelta: input.onDelta,
            workspace: input.script.workspace || {},
            outline,
            excerpt,
            from,
            to,
            existingContent: input.script.content,
        });
    }

    if (input.mode === "generate") {
        const outline = input.script.workspace?.outline?.trim();
        if (outline) {
            const highest = highestEpisodeNumber(input.script.content || "");
            const total = input.script.workspace?.episodes || 24;
            const from = highest + 1;
            if (from > total) {
                throw new Error("all planned episodes already written");
            }
            const to = Math.min(total, from + 2);
            return generateScriptEpisodeBatch({
                config: input.config,
                model: input.model,
                skills: input.skills,
                signal: input.signal,
                onDelta: input.onDelta,
                workspace: input.script.workspace || {},
                outline,
                from,
                to,
                existingContent: input.script.content,
            });
        }
        // No outline yet — generate the outline (caller should store as workspace.outline).
        return generateScriptOutline({
            config: input.config,
            model: input.model,
            skills: input.skills,
            signal: input.signal,
            onDelta: input.onDelta,
            workspace: {
                ...(input.script.workspace || {}),
                idea: input.script.workspace?.idea || input.instruction || input.script.title,
            },
            instruction: input.instruction,
        });
    }

    const skillBlock = skillSystemBlock(input.skills);
    return askText({
        config: input.config,
        model: input.model,
        signal: input.signal,
        onDelta: input.onDelta,
        system: screenwriterSystemPrompt(skillBlock),
        user: buildContinueOrRevisePrompt(input),
    });
}

export function isAdaptScript(script: { source?: ScriptRecord["source"]; workspace?: ScriptRecord["workspace"] }) {
    return script.workspace?.writingMode === "adapt" || script.source === "fanqie";
}

export function hasAdaptOutline(outline?: string) {
    return /分集大纲|###\s*第\s*\d+\s*集/.test(outline || "");
}

export function mergeGeneratedContent(mode: ScriptAiMode, previous: string, generated: string) {
    const next = generated.trim();
    if (!next) return previous;
    if ((mode === "continue" || mode === "generate") && previous.trim()) {
        return `${previous.trimEnd()}\n\n${next}`;
    }
    return next;
}

export type ScriptMetaResult = {
    title: string;
    logline?: string;
    mood?: string;
};

export async function generateScriptMeta(input: {
    config: AiConfig;
    model: string;
    content: string;
    workspace?: ScriptWorkspace;
    signal?: AbortSignal;
}): Promise<ScriptMetaResult> {
    if (!input.model.trim()) throw new Error("model required");
    const brief = workspaceBrief(input.workspace);
    const raw = await askText({
        config: input.config,
        model: input.model,
        signal: input.signal,
        system: '你是短剧片名策划。只输出 JSON：{ "title": string, "logline": string, "mood": string }。title 要有市场感、不超过 12 个汉字，不要加书名号。',
        user: [brief, "根据下列内容起一个片名，并给一句 logline 与 mood。", input.content.slice(0, 6000)].filter(Boolean).join("\n\n"),
    });
    const match = raw.match(/\{[\s\S]*\}/);
    if (match) {
        try {
            const parsed = JSON.parse(match[0]) as Partial<ScriptMetaResult>;
            const title = String(parsed.title || "").trim().replace(/[《》「」『』"']/g, "");
            if (title) {
                return {
                    title,
                    logline: typeof parsed.logline === "string" ? parsed.logline.trim() : undefined,
                    mood: typeof parsed.mood === "string" ? parsed.mood.trim() : undefined,
                };
            }
        } catch {
            // fall through
        }
    }
    const line = raw
        .split("\n")
        .map((item) => item.trim())
        .find((item) => item && !item.startsWith("{"));
    return { title: (line || "未命名剧本").replace(/[《》「」『』"']/g, "").slice(0, 24) };
}
