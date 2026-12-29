import type { NavigateFunction } from "react-router-dom";

import { toolCallDetail, toolName } from "@canvas/components/agent/agent-event-formatters";
import {
    agentDocumentGuidance,
    buildAgentDocumentContext,
    READ_ATTACHMENT_TOOL,
    readAttachment,
    readAttachmentTool,
    withDocumentBlock,
    type AgentDocumentContext,
} from "@canvas/lib/agent/agent-documents";
import { buildBuiltinAgentSystemPrompt } from "@canvas/lib/agent/builtin-agent-context";
import {
    builtinAgentTools,
    executeBuiltinAgentTool,
    type BuiltinAgentToolCall,
    type BuiltinAgentToolDefinition,
    type BuiltinAgentToolResult,
} from "@canvas/lib/agent/builtin-agent-tools";
import {
    hasReActActions,
    parseReActActions,
    stripReActBlocks,
} from "@canvas/lib/agent/react-parser";
import {
    requestBuiltinAgentChatTurn,
    type BuiltinAgentChatMessage,
    type BuiltinAgentContentPart,
    type BuiltinAgentToolChoice,
} from "@canvas/services/api/builtin-agent-chat";
import type { AiConfig } from "@canvas/stores/use-config-store";
import type { AgentAttachment, AgentCanvasContext, AgentChatItem, AgentMessageAttachment } from "@canvas/stores/use-agent-store";
import { randomId } from "@canvas/lib/utils";

export const BUILTIN_AGENT_MAX_TOOL_ROUNDS = 60;
const MAX_NO_TOOL_RETRIES = 2;
/** Names models commonly invent when they want to read a file. */
const READ_FILE_ALIASES = new Set(["read_file", "readFile", "read", "file_read", "read_document", "read_text_file"]);

export type BuiltinAgentHarnessHandlers = {
    onAssistantDelta: (assistantId: string, text: string) => void;
    onAssistantFinalize: (assistantId: string, text: string) => void;
    onToolStart: (item: AgentChatItem) => void;
    onToolFinish: (itemId: string, patch: Partial<AgentChatItem>) => void;
    onActivity?: (text: string) => void;
    onSubAgent?: (event: import("@canvas/lib/creative-harness").SubAgentEvent) => void;
};

export async function runBuiltinAgentHarness(options: {
    config: AiConfig;
    history: Array<{ role: "user" | "assistant"; content: string; attachments?: AgentMessageAttachment[] }>;
    userText: string;
    attachments?: AgentAttachment[];
    canvasContext: AgentCanvasContext | null;
    navigate: NavigateFunction;
    signal?: AbortSignal;
    handlers: BuiltinAgentHarnessHandlers;
    projectId?: string;
    workspaceMode?: "canvas" | "editor";
    projectKind?: string;
    threadFocus?: import("@canvas/lib/creative-harness").CreativeThreadFocus;
    profileSkillGuidance?: string;
    crewModels?: import("@canvas/lib/creative-harness").CrewModelMap;
    skillsForRole?: (role: import("@canvas/lib/creative-harness").CrewRoleId) => string;
}) {
    const {
        config,
        history,
        userText,
        attachments = [],
        canvasContext,
        navigate,
        signal,
        handlers,
        projectId,
        workspaceMode = "canvas",
        projectKind,
        threadFocus,
        profileSkillGuidance,
        crewModels,
        skillsForRole,
    } = options;
    const creative = workspaceMode === "editor";
    const promptOptions = { workspaceMode, projectKind, projectId, threadFocus, profileSkillGuidance };
    let liveSnapshot = canvasContext?.snapshot || null;
    const liveContext: AgentCanvasContext | null = canvasContext
        ? {
              ...canvasContext,
              get snapshot() {
                  return liveSnapshot || canvasContext.snapshot;
              },
              applyOps: (ops) => {
                  const next = canvasContext.applyOps(ops);
                  liveSnapshot = next;
                  return next;
              },
          }
        : null;

    const documents = await buildAgentDocumentContext([...history.map((item) => item.attachments), attachments]);
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const documentGuidance = agentDocumentGuidance(documents, creative);
    const systemPrompt = () => buildBuiltinAgentSystemPrompt(liveSnapshot, promptOptions) + (documentGuidance ? `\n${documentGuidance}` : "");

    const messages: BuiltinAgentChatMessage[] = [
        { role: "system", content: systemPrompt() },
        ...history.map((item, index) => ({ role: item.role, content: withDocumentBlock(item.content, documents.blocks[index]) })),
        { role: "user", content: buildUserContent(userText, attachments, documents.blocks[history.length]) },
    ];

    let finalText = "";
    let toolsDisabled = false;
    let noToolRetries = 0;
    // With documents in play the model decides for itself; forcing a tool call derails plain Q&A.
    const actionIntent =
        !documents.documents.length && (creative ? detectCreativeActionIntent(userText) : detectCanvasActionIntent(userText));
    let forceTools = actionIntent;
    // Canvas tools when a canvas is open; creative tools in Editor mode.
    const tools = () => {
        const available = builtinAgentTools({
            hasCanvas: Boolean(liveContext?.snapshot) && !creative,
            creative,
        }) as BuiltinAgentToolDefinition[];
        return documents.hasPartial ? [readAttachmentTool(documents), ...available] : available;
    };

    for (let round = 0; round < BUILTIN_AGENT_MAX_TOOL_ROUNDS; round += 1) {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        messages[0] = { role: "system", content: systemPrompt() };
        const assistantId = randomId();
        handlers.onActivity?.(`thinking:${round + 1}`);
        const activeTools = tools();
        const toolChoice: BuiltinAgentToolChoice =
            forceTools && activeTools.length ? "required" : "auto";

        let turn;
        try {
            turn = await requestBuiltinAgentChatTurnWithRetry(
                config,
                messages,
                activeTools,
                (text) => {
                    if (text.trim()) handlers.onAssistantDelta(assistantId, text);
                },
                signal,
                toolChoice,
            );
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            const toolProtocolError = /tool|function.?call|not support|unsupported|invalid|tool_choice/i.test(message);
            // Relays that reject tool_choice=required: retry once with auto.
            if (toolChoice === "required" && activeTools.length && toolProtocolError) {
                forceTools = false;
                turn = await requestBuiltinAgentChatTurnWithRetry(
                    config,
                    messages,
                    activeTools,
                    (text) => {
                        if (text.trim()) handlers.onAssistantDelta(assistantId, text);
                    },
                    signal,
                    "auto",
                );
            } else if (round === 0 && activeTools.length && toolProtocolError) {
                // Some relays reject tool schemas entirely; fall back to context-only chat once.
                toolsDisabled = true;
                turn = await requestBuiltinAgentChatTurnWithRetry(
                    config,
                    messages,
                    [],
                    (text) => {
                        if (text.trim()) handlers.onAssistantDelta(assistantId, text);
                    },
                    signal,
                    "auto",
                );
                finalText = turn.content || "";
                handlers.onAssistantFinalize(assistantId, finalText);
                return { text: finalText, toolRounds: 0, toolsDisabled: true };
            } else {
                throw error;
            }
        }

        // Models without native tool_calls sometimes emit ReAct text — convert before giving up.
        if (!turn.toolCalls.length && activeTools.length && hasReActActions(turn.content || "")) {
            const reactCalls = parseReActActions(turn.content || "");
            const known = new Set(activeTools.map((tool) => tool.function.name));
            const converted = reactCalls
                .filter((call) => known.has(call.name))
                .map((call) => ({
                    id: `react_${call.name}_${randomId()}`,
                    name: call.name,
                    arguments: JSON.stringify(call.args || {}),
                }));
            if (converted.length) {
                turn = {
                    content: stripReActBlocks(turn.content || ""),
                    toolCalls: converted,
                };
            }
        }

        finalText = turn.content || "";

        if (!turn.toolCalls.length) {
            const claimed = looksLikeClaimedMutation(finalText);
            const shouldRetry =
                activeTools.length > 0 &&
                noToolRetries < MAX_NO_TOOL_RETRIES &&
                (actionIntent || (claimed && (!documents.documents.length || MUTATION_REQUEST.test(userText))));
            if (shouldRetry) {
                noToolRetries += 1;
                forceTools = true;
                // Drop the hallucinated bubble; keep model text in history for the nudge round.
                handlers.onAssistantFinalize(assistantId, "");
                messages.push({ role: "assistant", content: finalText || "(no tool calls)" });
                messages.push({
                    role: "user",
                    content: creative
                        ? [
                              "STOP. You described novel/ledger changes but did NOT call any tools.",
                              "You MUST call creative_execute now. Do not claim chapters were written without ActionResult.ok + persistedPaths.",
                              "Multi-step novel goals: creative_execute action=run_novel_pipeline with args {count, brief|instruction, review?, polish?}.",
                              "Single-step: create_book / write_chapters / review_chapter / revise_chapter. Reply with tool calls only until mutations succeed.",
                          ].join("\n")
                        : [
                              "STOP. You described canvas/world changes but did NOT call any tools.",
                              "You MUST call tools now. Do not claim success in text and do not paste prompts only in chat.",
                              "Typical sequence: canvas_get_state → canvas_update_node_prompts (for existing node prompts) and/or canvas_apply_ops (and run_generation only if asked).",
                              "Use real node ids from canvas_get_state. Prefer one canvas_update_node_prompts batch. Reply with tool calls only until mutations succeed.",
                          ].join("\n"),
                });
                handlers.onActivity?.(`retry-tools:${noToolRetries}`);
                continue;
            }
            handlers.onAssistantFinalize(assistantId, finalText);
            return { text: finalText, toolRounds: round, toolsDisabled };
        }

        handlers.onAssistantFinalize(assistantId, finalText);
        forceTools = false;
        messages.push({
            role: "assistant",
            content: finalText,
            tool_calls: turn.toolCalls,
        });

        const availableNames = activeTools.map((tool) => tool.function.name);
        for (const rawCall of turn.toolCalls) {
            if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
            const argsJson = safeJson(rawCall.arguments);
            const callArgs = argsJson && typeof argsJson === "object" && !Array.isArray(argsJson) ? (argsJson as Record<string, unknown>) : {};
            const readsDocument =
                documents.documents.length > 0 &&
                (rawCall.name === READ_ATTACHMENT_TOOL ||
                    (READ_FILE_ALIASES.has(rawCall.name) && !availableNames.includes(rawCall.name) && (!creative || readAttachment(documents, callArgs).ok)));
            const call = readsDocument ? { ...rawCall, name: READ_ATTACHMENT_TOOL } : rawCall;
            const toolItemId = randomId();
            const label = toolName(call.name);
            handlers.onToolStart({
                id: toolItemId,
                role: "tool",
                title: label,
                text: "",
                detail: {
                    ...toolCallDetail(call.name, call.arguments, "running"),
                    kind: "builtin_tool",
                    name: call.name,
                    arguments: argsJson,
                },
            });
            handlers.onActivity?.(label);
            const storeContext = liveContext;
            const result = readsDocument ? runReadAttachment(call, documents, callArgs) : await executeBuiltinAgentTool(call, {
                canvasContext: storeContext,
                navigate,
                runtime: {
                    projectId,
                    aiConfig: config,
                    signal,
                    threadFocus,
                    crewModels,
                    skillsForRole,
                    onSubAgent: handlers.onSubAgent,
                    onStage: (stage, detail) => handlers.onActivity?.(detail ? `${stage}:${detail}` : stage),
                },
            });
            if (
                (call.name === "canvas_apply_ops" || call.name === "canvas_update_node_prompts") &&
                result.ok
            ) {
                liveSnapshot = storeContext?.snapshot || liveSnapshot;
            } else if (
                call.name === "canvas_get_state" ||
                call.name === "canvas_get_selection" ||
                call.name === "canvas_undo_ops"
            ) {
                liveSnapshot = storeContext?.snapshot || liveSnapshot;
            }
            const status = result.ok ? "completed" : "failed";
            handlers.onToolFinish(toolItemId, {
                text: result.summary,
                detail: {
                    ...toolCallDetail(call.name, call.arguments, status, result.ok ? "" : result.summary),
                    kind: "builtin_tool",
                    name: call.name,
                    arguments: argsJson,
                    result: result.result,
                    output: formatBuiltinToolOutput(call.name, result),
                },
            });
            messages.push({
                role: "tool",
                tool_call_id: call.id,
                content: JSON.stringify(serializeToolResult(result, availableNames)),
            });
        }
    }

    return { text: finalText, toolRounds: BUILTIN_AGENT_MAX_TOOL_ROUNDS, toolsDisabled };
}

/** User likely wants the agent to mutate or inspect the canvas via tools. */
export function detectCanvasActionIntent(text: string) {
    const value = text.trim();
    if (!value || isInformationalQuestion(value)) return false;
    return /创建|添加|新增|更新|修改|改写|改一下|优化|润色|重写|填充|写入|补全|设置|删除|移除|连接|连线|分镜|剧本|节点|提示词|生图|生成|导出|撤销|undo|create|add|update|edit|rewrite|polish|optimize|fill|set|delete|remove|connect|storyboard|script|node|prompt|generate|canvas_apply_ops|canvas_update_node_prompts|run_generation/i.test(
        value,
    );
}

/** User likely wants creative harness production actions in Editor mode. */
export function detectCreativeActionIntent(text: string) {
    const value = text.trim();
    if (!value || isInformationalQuestion(value)) return false;
    return /写章|下一章|续写|建书|创建书|审稿|审阅|修订|改稿|结算|伏笔|推演|短篇|剧本|分镜|同人|番外|仿写|翻译|封面|互动|开玩|从零|帮我写|连写|写到第|整条线|开书并|跑完|run_novel_pipeline|play_start|write_chapters|create_book|revise|review|forecast|creative_execute|workspace_read|workspace_write/i.test(
        value,
    );
}

function looksLikeClaimedMutation(text: string) {
    const value = text.trim();
    if (!value || isInformationalQuestion(value)) return false;
    return /已(经)?(完成)?(更新|创建|修改|写入|填充|添加|删除|连接|生成|优化|润色|写完|写好|落盘)|第\s*\d+\s*章(已经|已)?(写|完成)|prompts?\s+(have been|were|are)\s+(updated|filled|set|rewritten|optimized)|successfully\s+(updated|created|added|modified|optimized)|我已经(把|将)|节点的提示词已|提示词(已经|都)?(写好|更新|改好)/i.test(
        value,
    );
}

function runReadAttachment(call: BuiltinAgentToolCall, documents: AgentDocumentContext, args: Record<string, unknown>): BuiltinAgentToolResult {
    const result = readAttachment(documents, args);
    return { callId: call.id, name: call.name, ok: result.ok, summary: result.ok ? result.summary : result.error, result };
}

function serializeToolResult(result: BuiltinAgentToolResult, availableTools: string[]) {
    return {
        ok: result.ok,
        name: result.name,
        summary: result.summary,
        result: result.result,
        ...(!result.ok && !availableTools.includes(result.name)
            ? { availableTools, hint: "This tool does not exist. Use one of availableTools, or answer directly." }
            : {}),
    };
}

const MUTATION_REQUEST = /创建|添加|新增|更新|修改|改写|改一下|优化|润色|重写|填充|写入|写到|写进|补全|删除|移除|连接|生成|导出|撤销|放到|放进|帮我写|续写|连写|建书|审稿|修订|改稿|\b(create|add|update|edit|rewrite|delete|remove|generate|write|fill|connect)\b/i;

/** Questions about content that mention a noun like 剧本 but ask for no change. */
function isInformationalQuestion(text: string) {
    const asks = /讲了什么|讲的是什么|讲什么|说了什么|说的是什么|是什么|什么意思|怎么样|如何评价|你觉得|你认为|总结|概括|介绍一下|解释|分析一下|为什么|\b(what is|what's|what does|summar|explain|tell me about|what do you think)/i.test(text);
    if (!asks) return false;
    return !MUTATION_REQUEST.test(text);
}

function formatBuiltinToolOutput(name: string, result: BuiltinAgentToolResult) {
    if (!result.ok) return result.summary || "failed";
    if (name === "canvas_get_state" || name === "canvas_get_selection") {
        return compactJson(result.result, 2400);
    }
    if (name === "canvas_apply_ops" || name === "canvas_update_node_prompts") {
        return compactJson(result.result, 2400);
    }
    if (result.summary) return result.summary;
    return compactJson(result.result, 1800);
}

function compactJson(value: unknown, max = 1800) {
    try {
        const text = JSON.stringify(value, null, 2);
        if (!text) return "";
        return text.length <= max ? text : `${text.slice(0, max)}…`;
    } catch {
        return String(value ?? "");
    }
}

function safeJson(raw: string) {
    try {
        return JSON.parse(raw) as unknown;
    } catch {
        return raw;
    }
}

function isTransientNetworkError(error: unknown) {
    const message = (error instanceof Error ? error.message : String(error || "")).toLowerCase();
    return (
        message === "load failed" ||
        message.includes("network connection was lost") ||
        message.includes("failed to fetch") ||
        message.includes("networkerror") ||
        message.includes("err_network") ||
        message.includes("econnreset") ||
        message.includes("etimedout") ||
        message.includes("socket hang up")
    );
}

async function requestBuiltinAgentChatTurnWithRetry(
    config: Parameters<typeof requestBuiltinAgentChatTurn>[0],
    messages: Parameters<typeof requestBuiltinAgentChatTurn>[1],
    tools: Parameters<typeof requestBuiltinAgentChatTurn>[2],
    onDelta: Parameters<typeof requestBuiltinAgentChatTurn>[3],
    signal?: AbortSignal,
    toolChoice: BuiltinAgentToolChoice = "auto",
) {
    try {
        return await requestBuiltinAgentChatTurn(config, messages, tools, onDelta, { signal, toolChoice });
    } catch (error) {
        if (signal?.aborted || !isTransientNetworkError(error)) throw error;
        await new Promise((resolve) => window.setTimeout(resolve, 450));
        if (signal?.aborted) throw error;
        return requestBuiltinAgentChatTurn(config, messages, tools, onDelta, { signal, toolChoice });
    }
}

function buildUserContent(userText: string, attachments: AgentAttachment[], documentBlock = ""): string | BuiltinAgentContentPart[] {
    const images = attachments.filter((item) => item.type.startsWith("image/") && item.url);
    const text = withDocumentBlock(userText.trim(), documentBlock);
    if (!images.length) return text || userText;
    const parts: BuiltinAgentContentPart[] = [
        { type: "text", text: text || "Please review the attached image(s)." },
        ...images.map((item) => ({ type: "image_url" as const, image_url: { url: item.url } })),
    ];
    return parts;
}

export type { BuiltinAgentToolCall };
