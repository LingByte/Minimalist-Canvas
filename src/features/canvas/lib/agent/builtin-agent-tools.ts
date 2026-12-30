import type { NavigateFunction } from "react-router-dom";

import i18n from "@canvas/i18n";
import { isSiteTool, runSiteTool, type SiteToolName } from "@canvas/lib/agent/agent-site-tools";
import { compactCanvasSnapshot, readCanvasNodes, type CanvasQuery } from "@canvas/lib/agent/builtin-agent-context";
import { readLiveCanvasSnapshot, waitForCanvasGeneration, waitForWorkbenchGeneration } from "@canvas/lib/agent/wait-for-generation";
import { applyCanvasAgentOps, type CanvasAgentOp, type CanvasAgentSnapshot } from "@canvas/lib/canvas/canvas-agent-ops";
import { CREATIVE_ACTION_IDS } from "@canvas/lib/creative-harness/contracts";
import { loadCrewModelMapLocal } from "@canvas/lib/creative-harness/crew/model-routing";
import { isMcpToolName } from "@canvas/lib/mcp/mcp-client";
import { callMcpTool, mcpAgentTools } from "@canvas/stores/use-mcp-client-store";
import { useBuiltinSkillStore } from "@canvas/stores/use-builtin-skill-store";
import { randomId } from "@canvas/lib/utils";
import type { ResponseFunctionTool } from "@canvas/services/api/image";
import { useAgentStore, type AgentCanvasContext, type AgentPermissionMode } from "@canvas/stores/use-agent-store";

export type BuiltinAgentToolDefinition = {
    type: "function";
    function: {
        name: string;
        description: string;
        parameters: Record<string, unknown>;
    };
};

export type BuiltinAgentToolCall = {
    id: string;
    name: string;
    arguments: string;
};

export type BuiltinAgentToolResult = {
    callId: string;
    name: string;
    ok: boolean;
    summary: string;
    result: unknown;
};

export type BuiltinAgentToolOptions = {
    hasCanvas?: boolean;
    /** Editor / creative harness tools (workspace FS + production actions). */
    creative?: boolean;
};

/**
 * Built-in agent tools — mirror the MCP server's tool list (src-tauri/src/mcp.rs)
 * so the side-panel agent can drive the canvas without an external Codex process.
 */
export function builtinAgentTools(hasCanvasOrOptions: boolean | BuiltinAgentToolOptions = false): ResponseFunctionTool[] {
    const options: BuiltinAgentToolOptions =
        typeof hasCanvasOrOptions === "boolean" ? { hasCanvas: hasCanvasOrOptions } : hasCanvasOrOptions || {};
    const hasCanvas = Boolean(options.hasCanvas);
    const creative = Boolean(options.creative);
    const skills = useBuiltinSkillStore.getState().skills;
    const metaTools: ResponseFunctionTool[] = [
        {
            type: "function",
            function: {
                name: "update_plan",
                description: "Maintain a visible step-by-step plan. Call at task start for multi-step work and again whenever a step completes. tasks[] items: {step: string, status: 'pending'|'inProgress'|'completed'|'failed'}.",
                parameters: {
                    type: "object",
                    properties: {
                        tasks: { type: "array", items: { type: "object", properties: { step: { type: "string" }, status: { type: "string" } } } },
                        explanation: { type: "string" },
                    },
                    required: ["tasks"],
                },
            },
        },
    ];
    if (skills.length) {
        metaTools.push({
            type: "function",
            function: {
                name: "use_skill",
                description: `Activate a local skill's instructions. Available skills: ${skills.map((skill) => `${skill.name}${skill.description ? ` — ${skill.description.split("\n")[0]}` : ""}`).join("; ")}.`,
                parameters: {
                    type: "object",
                    properties: { name: { type: "string" } },
                    required: ["name"],
                },
            },
        });
    }
    const tools: ResponseFunctionTool[] = [
        {
            type: "function",
            function: {
                name: "canvas_list_projects",
                description: "List saved canvas projects.",
                parameters: {
                    type: "object",
                    properties: {
                        keyword: { type: "string" },
                        page: { type: "number" },
                        pageSize: { type: "number" },
                    },
                },
            },
        },
        {
            type: "function",
            function: {
                name: "generation_get_status",
                description: "Get generation task status across canvas/workbench. Canvas run_generation and workbench generate already wait for success or failure; use this only to inspect leftover or earlier tasks. scope: 'all'|'canvas'|'image'|'video'.",
                parameters: {
                    type: "object",
                    properties: {
                        scope: { type: "string" },
                        taskId: { type: "string" },
                        nodeIds: { type: "array", items: { type: "string" } },
                        limit: { type: "number" },
                    },
                },
            },
        },
        {
            type: "function",
            function: {
                name: "prompts_search",
                description: "Search the prompt library.",
                parameters: {
                    type: "object",
                    properties: {
                        keyword: { type: "string" },
                        category: { type: "string" },
                        tags: { type: "array", items: { type: "string" } },
                        page: { type: "number" },
                        pageSize: { type: "number" },
                    },
                },
            },
        },
        {
            type: "function",
            function: {
                name: "assets_list",
                description: "List saved assets. kind: 'all'|'text'|'image'|'video'.",
                parameters: {
                    type: "object",
                    properties: {
                        kind: { type: "string" },
                        keyword: { type: "string" },
                        page: { type: "number" },
                        pageSize: { type: "number" },
                    },
                },
            },
        },
        {
            type: "function",
            function: {
                name: "assets_add",
                description: "Add an asset. kind 'text' requires title+content; kind 'image' requires title+imageUrl.",
                parameters: {
                    type: "object",
                    properties: {
                        kind: { type: "string" },
                        title: { type: "string" },
                        content: { type: "string" },
                        imageUrl: { type: "string" },
                        tags: { type: "array", items: { type: "string" } },
                        note: { type: "string" },
                    },
                },
            },
        },
        {
            type: "function",
            function: {
                name: "workbench_image_get_config",
                description: "Get current image-workbench config and selectable models/options.",
                parameters: { type: "object", properties: {} },
            },
        },
        {
            type: "function",
            function: {
                name: "workbench_image_generate",
                description: "Configure and optionally start image generation in the workbench without leaving the current page. When run is not false, this waits until the task succeeds or fails and returns that result. On an open canvas, prefer updating image nodes and run_generation instead.",
                parameters: {
                    type: "object",
                    properties: {
                        prompt: { type: "string" },
                        model: { type: "string" },
                        quality: { type: "string" },
                        size: { type: "string" },
                        count: { type: "number" },
                        run: { type: "boolean" },
                    },
                },
            },
        },
        {
            type: "function",
            function: {
                name: "workbench_video_get_config",
                description: "Get current video-workbench config and selectable models/options.",
                parameters: { type: "object", properties: {} },
            },
        },
        {
            type: "function",
            function: {
                name: "workbench_video_generate",
                description: "Configure and optionally start video generation in the workbench without leaving the current page. When run is not false, this waits until the task succeeds or fails and returns that result. On an open canvas, prefer updating video nodes and run_generation instead.",
                parameters: {
                    type: "object",
                    properties: {
                        prompt: { type: "string" },
                        model: { type: "string" },
                        seconds: { type: "string" },
                        size: { type: "string" },
                        resolution: { type: "string" },
                        generateAudio: { type: "boolean" },
                        watermark: { type: "boolean" },
                        run: { type: "boolean" },
                    },
                },
            },
        },
    ];

    const creativeTools: ResponseFunctionTool[] = creative
        ? [
              {
                  type: "function",
                  function: {
                      name: "workspace_list",
                      description: "List files/directories under the current project workspace (relative path).",
                      parameters: {
                          type: "object",
                          properties: { path: { type: "string", description: "Relative directory, default ''" } },
                      },
                  },
              },
              {
                  type: "function",
                  function: {
                      name: "workspace_read_file",
                      description: "Read a UTF-8 text file from the project workspace by relative path.",
                      parameters: {
                          type: "object",
                          properties: { path: { type: "string" } },
                          required: ["path"],
                      },
                  },
              },
              {
                  type: "function",
                  function: {
                      name: "workspace_write_file",
                      description: "Write a UTF-8 text file in the project workspace (creates parents). Prefer creative_execute for production pipelines.",
                      parameters: {
                          type: "object",
                          properties: { path: { type: "string" }, content: { type: "string" } },
                          required: ["path", "content"],
                      },
                  },
              },
              {
                  type: "function",
                function: {
                    name: "creative_execute",
                    description:
                        "Run a Creative Harness production action. action MUST be one of the enum values — never invent names. Discussion is not enough—mutations must use this. For novel multi-step goals prefer action=run_novel_pipeline with args {count(1-5), brief|instruction, title?, genre?, review?, polish?}: auto create_book if needed → write_chapters → optional review/polish. Single-step: create_book, write_chapters, review_chapter, revise_chapter, schedule_write (count>5). A chapter held by the validator lives in .minimalist/runtime/chapter-NN.hold.md: revalidate_held_chapter {chapterNumber?} re-checks it with the full text and commits or keeps it held. Per-role crew models: list_crew_models, then set_crew_models with args {models:{role: value}} using the listed values. Isolated sub-agents never inherit parent chat. spawn_crew_worker / crew_roundtable for parallel workers. Reference: bind_reference_novel. Success = ActionResult.persistedPaths + artifactRevision.",
                    parameters: {
                        type: "object",
                        properties: {
                            action: {
                                type: "string",
                                enum: [...CREATIVE_ACTION_IDS],
                                description: "Creative Harness action id (see listRegisteredActions).",
                            },
                            args: { type: "object" },
                              profileId: { type: "string" },
                          },
                          required: ["action"],
                      },
                  },
              },
              {
                  type: "function",
                  function: {
                      name: "novel_library_list",
                      description:
                          "List locally downloaded novels from the desktop novel library (path + name). Use a path as libraryPath with creative_execute bind_reference_novel or style_analyze/import_chapters.",
                      parameters: { type: "object", properties: {} },
                  },
              },
          ]
        : [];

    if (!hasCanvas) return [...metaTools, ...creativeTools, ...tools, ...mcpAgentTools()];

    return [
        {
            type: "function",
            function: {
                name: "canvas_get_state",
                description:
                    "Get a compact canvas snapshot for planning: node id/type/title/position, text/prompt excerpts, Script storyboard row summaries (shot/duration/plot/imageNodeId/videoNodeId), connections, selection, and viewport. Prefer this over guessing ids. Results are paged (48 by default): filter to narrow them, and when nextOffset is returned call again with that offset.",
                parameters: {
                    type: "object",
                    properties: {
                        nodeType: { type: "string", description: "Only this type: text, image, video, audio, script, config, group, director" },
                        query: { type: "string", description: "Case-insensitive substring of title, prompt or text" },
                        emptyPrompt: { type: "boolean", description: "Only nodes whose prompt is empty" },
                        nodeIds: { type: "array", items: { type: "string" } },
                        offset: { type: "number", description: "Start index; use nextOffset from the previous page" },
                        limit: { type: "number", description: "Page size, default 48, max 100" },
                    },
                },
            },
        },
        {
            type: "function",
            function: {
                name: "canvas_get_selection",
                description: "Get the nodes the user currently has selected on the canvas. Paged like canvas_get_state.",
                parameters: { type: "object", properties: { offset: { type: "number" }, limit: { type: "number" } } },
            },
        },
        {
            type: "function",
            function: {
                name: "canvas_read_nodes",
                description: "Read the FULL prompt, text content, storyboard rows and connections of specific nodes. About 30000 characters per call; if a node returns nextOffset, call again with that offset.",
                parameters: {
                    type: "object",
                    properties: { nodeIds: { type: "array", items: { type: "string" } }, offset: { type: "number" } },
                    required: ["nodeIds"],
                },
            },
        },
        {
            type: "function",
            function: {
                name: "canvas_apply_ops",
                description:
                    "Apply operations to the open canvas. Ops: {type:'add_node',nodeType?,title?,x?,y?,width?,height?,metadata?} | {type:'update_node',id,metadata?|patch?} | {type:'delete_node',id?|ids?|nodeType?} | {type:'connect_nodes',fromNodeId,toNodeId} | {type:'delete_connections',id?|ids?|all?} | {type:'set_viewport',viewport:{x,y,zoom}} | {type:'select_nodes',ids[]} | {type:'run_generation',nodeId,mode?('text'|'image'|'video'|'audio'),prompt?}. run_generation waits until each targeted job succeeds or fails and returns those results; continue from the outcome. For filling prompts on existing nodes prefer canvas_update_node_prompts. Example update_node: {type:'update_node',id:'image-123',metadata:{prompt:'...',composerContent:'...'}}. nodeType includes 'text','image','video','audio','config','script','director','group'. For storyboards prefer nodeType 'script' with metadata.storyboard.rows[] = [{id?,shotNumber,durationSeconds,plotDescription,imageNodeId?,videoNodeId?}]. Missing script storyboard is auto-initialized. Send at most 15 add_node/update_node ops with long content per call and continue in later calls. Returns an audit + updated counts.",
                parameters: {
                    type: "object",
                    properties: { ops: { type: "array", items: { type: "object" } } },
                    required: ["ops"],
                },
            },
        },
        {
            type: "function",
            function: {
                name: "canvas_update_node_prompts",
                description:
                    "REQUIRED tool when filling/rewriting/optimizing prompts on EXISTING canvas nodes. Prefer this over chat text or canvas_apply_ops update_node. Call canvas_get_state first for real nodeIds, then send items[{nodeId,prompt,title?}] with at most 15 items per call. For more nodes, make further calls one after another. Writes metadata.prompt + metadata.composerContent (and text content for text nodes). Does NOT start generation. Never claim prompts updated without this tool succeeding.",
                parameters: {
                    type: "object",
                    properties: {
                        items: {
                            type: "array",
                            items: {
                                type: "object",
                                properties: {
                                    nodeId: { type: "string" },
                                    prompt: { type: "string" },
                                    title: { type: "string" },
                                },
                                required: ["nodeId", "prompt"],
                            },
                        },
                    },
                    required: ["items"],
                },
            },
        },
        {
            type: "function",
            function: {
                name: "canvas_undo_ops",
                description: "Undo the most recently applied canvas ops batch.",
                parameters: { type: "object", properties: {} },
            },
        },
        ...tools,
        ...creativeTools,
        ...mcpAgentTools(),
        ...metaTools,
    ];
}

export type BuiltinAgentToolRuntimeContext = {
    projectId?: string;
    aiConfig?: import("@canvas/stores/use-config-store").AiConfig | null;
    signal?: AbortSignal;
    threadFocus?: import("@canvas/lib/creative-harness").CreativeThreadFocus;
    crewModels?: import("@canvas/lib/creative-harness").CrewModelMap;
    skillsForRole?: (role: import("@canvas/lib/creative-harness").CrewRoleId) => string;
    onSubAgent?: (event: import("@canvas/lib/creative-harness").SubAgentEvent) => void;
    onStage?: (stage: string, detail?: string) => void;
    onRetry?: import("@canvas/services/api/agent-request-retry").AgentRetryHandler;
};

/** Dispatch a tool call for the built-in agent. */
export async function runBuiltinAgentTool(
    name: string,
    args: Record<string, unknown>,
    _navigate: NavigateFunction,
    canvasContextOverride?: AgentCanvasContext | null,
    runtime?: BuiltinAgentToolRuntimeContext,
): Promise<unknown> {
    // Prefer the harness live context so multi-round tool loops see ops applied in this turn.
    const canvasContext = canvasContextOverride ?? useAgentStore.getState().canvasContext;
    switch (name) {
        case "update_plan": {
            // The panel renders the plan card; the model just needs confirmation.
            const tasks = Array.isArray(args.tasks) ? args.tasks : [];
            return { ok: true, tasks: tasks.length };
        }
        case "use_skill": {
            const store = useBuiltinSkillStore.getState();
            const skillName = String(args.name || "").trim();
            const skill = store.skills.find((item) => item.name === skillName);
            if (!skill) throw new Error(i18n.t("agent.builtin.skillNotFound", { name: skillName }));
            store.select(skill.name);
            const projectId = runtime?.projectId || canvasContext?.snapshot?.projectId;
            let packageRoot = "";
            if (projectId) {
                try {
                    const { materializeSkillPackage } = await import("@canvas/lib/agent/materialize-skill-package");
                    packageRoot = await materializeSkillPackage(skill, projectId);
                } catch {
                    packageRoot = "";
                }
            }
            const { canvasSkillRuntimeNote } = await import("@canvas/lib/agent/skill-display");
            return {
                ok: true,
                skill: skill.name,
                instructions: skill.instructions,
                files: Object.keys(skill.files || {}),
                ...(packageRoot ? { packageRoot } : {}),
                runtime: canvasSkillRuntimeNote(skill.name),
            };
        }
        case "canvas_get_state": {
            const snapshot = canvasContext?.snapshot;
            if (!snapshot) throw new Error(i18n.t("agent.mcp.noCanvas"));
            return compactCanvasSnapshot(snapshot, canvasQueryFromArgs(args));
        }
        case "canvas_get_selection": {
            const snapshot = canvasContext?.snapshot;
            if (!snapshot) throw new Error(i18n.t("agent.mcp.noCanvas"));
            return compactCanvasSnapshot(snapshot, { ...canvasQueryFromArgs(args), selectionOnly: true });
        }
        case "canvas_read_nodes": {
            const snapshot = canvasContext?.snapshot;
            if (!snapshot) throw new Error(i18n.t("agent.mcp.noCanvas"));
            const { nodeIds = [], offset } = canvasQueryFromArgs(args);
            if (!nodeIds.length) throw new Error("nodeIds is required");
            return { ...readCanvasNodes(snapshot, nodeIds.slice(0, 30), offset), ...(nodeIds.length > 30 ? { notRead: nodeIds.slice(30) } : {}) };
        }
        case "canvas_apply_ops": {
            const applyOps = canvasContext?.applyOps;
            const snapshot = canvasContext?.snapshot;
            if (!applyOps || !snapshot) throw new Error(i18n.t("agent.mcp.noCanvas"));
            const rawOps = Array.isArray(args.ops) ? (args.ops as CanvasAgentOp[]) : [];
            if (!rawOps.length) throw new Error(i18n.t("agent.mcp.opsRequired"));
            // Pre-assign ids for add_node/connect_nodes so the dry-run audit and the real apply produce identical ids.
            const ops = rawOps.map((op) => {
                if (op?.type === "add_node" && !op.id) return { ...op, id: `${op.nodeType || "text"}-${randomId()}` };
                if (op?.type === "connect_nodes" && !op.id) return { ...op, id: randomId() };
                return op;
            });
            const audit = auditCanvasOps(snapshot, ops);
            const next = applyOps(ops);
            const generationModes = ops.flatMap((op) => (op?.type === "run_generation" ? [op.mode] : []));
            const generation = audit.generationQueued.length
                ? await waitForCanvasGeneration(audit.generationQueued, snapshot, generationModes, {
                      signal: runtime?.signal,
                      getSnapshot: () => readLiveCanvasSnapshot(next),
                      onProgress: (pending, total) => runtime?.onStage?.(i18n.t("agent.builtin.progress.waitingGeneration", { pending, total })),
                  })
                : undefined;
            const live = generation ? readLiveCanvasSnapshot(next) || next : next;
            return {
                ...audit,
                nodes: live.nodes.length,
                connections: live.connections.length,
                selectedNodeIds: live.selectedNodeIds,
                state: stateAfterOps(live, [...audit.createdNodeIds, ...audit.generationQueued, ...ops.flatMap((op) => (op?.type === "update_node" && op.id ? [op.id] : []))]),
                ...(generation ? { generation } : {}),
            };
        }
        case "canvas_update_node_prompts": {
            const applyOps = canvasContext?.applyOps;
            const snapshot = canvasContext?.snapshot;
            if (!applyOps || !snapshot) throw new Error(i18n.t("agent.mcp.noCanvas"));
            const items = Array.isArray(args.items) ? args.items : [];
            if (!items.length) throw new Error(i18n.t("agent.mcp.opsRequired"));
            const known = new Set(snapshot.nodes.map((node) => node.id));
            const ops: CanvasAgentOp[] = [];
            const skipped: Array<{ nodeId: string; reason: string }> = [];
            const updated: string[] = [];
            for (const raw of items) {
                if (!raw || typeof raw !== "object") continue;
                const item = raw as { nodeId?: unknown; prompt?: unknown; title?: unknown };
                const nodeId = String(item.nodeId || "").trim();
                const prompt = typeof item.prompt === "string" ? item.prompt : "";
                const title = typeof item.title === "string" ? item.title.trim() : "";
                if (!nodeId) {
                    skipped.push({ nodeId: "", reason: "missing nodeId" });
                    continue;
                }
                if (!known.has(nodeId)) {
                    skipped.push({ nodeId, reason: "node not found" });
                    continue;
                }
                if (!prompt.trim()) {
                    skipped.push({ nodeId, reason: "empty prompt" });
                    continue;
                }
                updated.push(nodeId);
                ops.push({
                    type: "update_node",
                    id: nodeId,
                    ...(title ? { patch: { title } } : {}),
                    metadata: { prompt, composerContent: prompt },
                });
            }
            if (!ops.length) {
                return { ok: false, updated: [], skipped, reason: "no valid items" };
            }
            const audit = auditCanvasOps(snapshot, ops);
            const next = applyOps(ops);
            return {
                ...audit,
                ok: true,
                updated,
                skipped,
                nodes: next.nodes.length,
                state: stateAfterOps(next, updated),
            };
        }
        case "canvas_undo_ops": {
            const undoOps = canvasContext?.undoOps;
            if (!undoOps || !canvasContext?.canUndo) throw new Error(i18n.t("agent.mcp.nothingToUndo"));
            const undone = undoOps();
            return undone ? { ok: true, state: compactCanvasSnapshot(undone) } : undone;
        }
        case "novel_library_list": {
            const { listLocalNovels } = await import("@canvas/services/novel-library");
            const items = await listLocalNovels();
            return {
                ok: true,
                count: items.length,
                items: items.slice(0, 80).map((item) => ({
                    name: item.name,
                    path: item.path,
                    ext: item.ext,
                    size: item.size,
                })),
            };
        }
        case "workspace_list":
        case "workspace_read_file":
        case "workspace_write_file":
        case "creative_execute": {
            const projectId = runtime?.projectId || canvasContext?.snapshot?.projectId;
            if (!projectId) throw new Error("No project workspace open");
            const { listWorkspaceChildren, readWorkspaceTextFile, writeWorkspaceTextFile } = await import(
                "@canvas/lib/project-workspace-fs"
            );
            if (name === "workspace_list") {
                return listWorkspaceChildren(projectId, String(args.path || ""));
            }
            if (name === "workspace_read_file") {
                const path = String(args.path || "").trim();
                if (!path) throw new Error("path required");
                const content = await readWorkspaceTextFile(projectId, path);
                return { ok: true, path, content: content.length > 20000 ? `${content.slice(0, 20000)}…` : content, chars: content.length };
            }
            if (name === "workspace_write_file") {
                const path = String(args.path || "").trim();
                const content = String(args.content ?? "");
                if (!path) throw new Error("path required");
                await writeWorkspaceTextFile(projectId, path, content);
                return { ok: true, path, bytes: content.length };
            }
            const {
                applyThreadFocusToArgs,
                buildHarnessEnvironment,
                createTauriHarnessFileStore,
                executeHarnessAction,
                listRegisteredActions,
            } = await import("@canvas/lib/creative-harness");
            const { useConfigStore } = await import("@canvas/stores/use-config-store");
            const action = String(args.action || "").trim();
            if (!action) throw new Error("action required");
            if (!listRegisteredActions().some((item) => item.actionId === action)) {
                throw new Error(`unknown_action: '${action}' is not a creative action; use one of the action enum values`);
            }
            const aiConfig = runtime?.aiConfig || useConfigStore.getState().config;
            // The panel snapshots crew models on mount; pick up set_crew_models changes immediately.
            const persistedCrewModels = loadCrewModelMapLocal(projectId);
            const rawArgs =
                args.args && typeof args.args === "object" && !Array.isArray(args.args)
                    ? (args.args as Record<string, unknown>)
                    : {};
            const harnessArgs = applyThreadFocusToArgs(action, rawArgs, runtime?.threadFocus);
            if (harnessArgs.source == null) harnessArgs.source = "agent";
            const result = await executeHarnessAction({
                actionId: action,
                args: harnessArgs,
                profileId:
                    (typeof args.profileId === "string" && args.profileId) || runtime?.threadFocus?.profileId
                        ? ((args.profileId as import("@canvas/lib/creative-harness").WorkProfileId | undefined) ||
                              (runtime?.threadFocus?.profileId as import("@canvas/lib/creative-harness").WorkProfileId | undefined))
                        : undefined,
                env: buildHarnessEnvironment({
                    projectId,
                    files: createTauriHarnessFileStore(projectId),
                    config: aiConfig,
                    signal: runtime?.signal,
                    crewModels: Object.keys(persistedCrewModels).length ? persistedCrewModels : runtime?.crewModels,
                    skillsForRole: runtime?.skillsForRole,
                    onSubAgent: runtime?.onSubAgent,
                    onStage: runtime?.onStage,
                    onRetry: runtime?.onRetry,
                }),
            });
            return result;
        }
        default:
            if (isMcpToolName(name)) return callMcpTool(name, args);
            if (isSiteTool(name)) {
                const result = await runSiteTool(name as SiteToolName, args, { canvasSnapshot: readLiveCanvasSnapshot(canvasContext?.snapshot) });
                if ((name === "workbench_image_generate" || name === "workbench_video_generate") && result && typeof result === "object") {
                    const payload = result as { run?: boolean; taskId?: string; note?: string };
                    if (payload.run !== false && payload.taskId) {
                        const kind = name === "workbench_video_generate" ? "video" : "image";
                        const waited = await waitForWorkbenchGeneration(payload.taskId, kind, {
                            signal: runtime?.signal,
                            onProgress: (pending, total) => runtime?.onStage?.(i18n.t("agent.builtin.progress.waitingGeneration", { pending, total })),
                        });
                        const status = waited.task?.status;
                        const noteKey =
                            status === "succeeded"
                                ? kind === "video"
                                    ? "videoGenerationSucceeded"
                                    : "imageGenerationSucceeded"
                                : status === "failed"
                                  ? kind === "video"
                                      ? "videoGenerationFailed"
                                      : "imageGenerationFailed"
                                  : waited.timedOut
                                    ? "generationWaitTimeout"
                                    : kind === "video"
                                      ? "videoGenerationStarted"
                                      : "imageGenerationStarted";
                        return {
                            ...payload,
                            ok: status !== "failed",
                            waited: waited.waited,
                            timedOut: waited.timedOut,
                            notStarted: waited.notStarted,
                            task: waited.task,
                            status: status || (waited.notStarted ? "queued" : "running"),
                            error: waited.task?.error,
                            note: i18n.t(`agent.siteTools.${noteKey}`),
                        };
                    }
                }
                return result;
            }
            throw new Error(i18n.t("agent.siteTools.unknownTool", { name }));
    }
}

function canvasQueryFromArgs(args: Record<string, unknown>): CanvasQuery {
    const ids = Array.isArray(args.nodeIds) ? args.nodeIds : typeof args.nodeIds === "string" ? [args.nodeIds] : [];
    return {
        nodeType: typeof args.nodeType === "string" ? args.nodeType : undefined,
        query: typeof args.query === "string" ? args.query : undefined,
        emptyPrompt: args.emptyPrompt === true || args.emptyPrompt === "true",
        nodeIds: ids.map(String),
        offset: Number(args.offset) || 0,
        limit: Number(args.limit) || undefined,
    };
}

/** On a large canvas, echo back the nodes that changed instead of the first page. */
function stateAfterOps(snapshot: CanvasAgentSnapshot, touched: string[]) {
    return compactCanvasSnapshot(snapshot, snapshot.nodes.length > 48 && touched.length ? { nodeIds: touched } : {});
}

/** Compact JSON string for a tool result sent back to the model. */
export function toolResultText(result: unknown): string {
    if (typeof result === "string") return result;
    try {
        const text = JSON.stringify(result);
        return text.length > 12000 ? `${text.slice(0, 12000)}…` : text;
    } catch {
        return String(result);
    }
}

/**
 * Whether a tool call needs user confirmation before running.
 * - generation tools (billing) ask in "request" and "automatic" modes
 * - canvas_apply_ops asks when it contains run_generation (both modes) or delete_* (request mode)
 * - mcp__* external tools and canvas_undo_ops ask in "request" mode
 * - "full" mode never asks
 */
export function toolNeedsApproval(name: string, args: Record<string, unknown>, mode: AgentPermissionMode): boolean {
    if (mode === "full") return false;
    if (name === "creative_execute") {
        const action = String(args.action || "");
        const nested = args.args && typeof args.args === "object" && !Array.isArray(args.args) ? (args.args as Record<string, unknown>) : {};
        if (nested.confirmed === true || nested.source === "explicit" || nested.source === "ui") {
            // already confirmed / production UI
        } else if (
            action === "delete_latest_chapter" ||
            action === "rewrite_chapter" ||
            action === "commit_rewrite_workspace" ||
            action === "replace_chapter_text" ||
            action === "schedule_write" ||
            action === "remove_node"
        ) {
            return true;
        }
        if (mode === "request") return true;
        return false;
    }
    if (name === "workspace_write_file" && mode === "request") return true;
    if (name === "workbench_image_generate" || name === "workbench_video_generate") return true;
    if (name === "canvas_apply_ops") {
        const ops = Array.isArray(args.ops) ? (args.ops as CanvasAgentOp[]) : [];
        if (ops.some((op) => op?.type === "run_generation")) return true;
        if (mode === "request" && ops.some((op) => op?.type === "delete_node" || op?.type === "delete_connections")) return true;
        return false;
    }
    if (mode !== "request") return false;
    if (name === "canvas_undo_ops" || isMcpToolName(name)) return true;
    return false;
}

/**
 * Dry-run audit for canvas_apply_ops: simulate each op through the pure
 * applyCanvasAgentOps so the model gets a per-op report (applied/skipped +
 * reason + created ids) and can act on it in the next round.
 */
function auditCanvasOps(snapshot: CanvasAgentSnapshot, ops: CanvasAgentOp[]) {
    let sim = snapshot;
    const skipped: Array<{ index: number; type: string; reason: string }> = [];
    const createdNodeIds: string[] = [];
    const createdConnectionIds: string[] = [];
    const generationQueued: string[] = [];

    ops.forEach((op, index) => {
        if (!op?.type) {
            skipped.push({ index, type: "unknown", reason: "missing type" });
            return;
        }
        if (op.type === "run_generation") {
            if (op.nodeId && sim.nodes.some((node) => node.id === op.nodeId)) generationQueued.push(op.nodeId);
            else skipped.push({ index, type: op.type, reason: "target node not found" });
            return;
        }
        const before = sim;
        sim = applyCanvasAgentOps(sim, [op]);
        switch (op.type) {
            case "add_node": {
                const created = sim.nodes.filter((node) => !before.nodes.some((prev) => prev.id === node.id)).map((node) => node.id);
                createdNodeIds.push(...created);
                break;
            }
            case "update_node":
                if (!op.id) skipped.push({ index, type: op.type, reason: "missing id" });
                else if (!before.nodes.some((node) => node.id === op.id)) skipped.push({ index, type: op.type, reason: `node ${op.id} not found` });
                break;
            case "delete_node": {
                const removed = before.nodes.length - sim.nodes.length;
                if (!removed) skipped.push({ index, type: op.type, reason: "no matching nodes" });
                break;
            }
            case "delete_connections": {
                const removed = before.connections.length - sim.connections.length;
                if (!removed) skipped.push({ index, type: op.type, reason: op.all ? "no connections" : "no matching connection ids" });
                break;
            }
            case "connect_nodes": {
                const added = sim.connections.length - before.connections.length;
                if (added) {
                    const created = sim.connections.filter((conn) => !before.connections.some((prev) => prev.id === conn.id)).map((conn) => conn.id);
                    createdConnectionIds.push(...created);
                } else {
                    const reason = !op.fromNodeId || !op.toNodeId
                        ? "missing fromNodeId/toNodeId"
                        : before.connections.some((conn) => conn.fromNodeId === op.fromNodeId && conn.toNodeId === op.toNodeId)
                          ? "already connected"
                          : "endpoint node not found";
                    skipped.push({ index, type: op.type, reason });
                }
                break;
            }
            case "set_viewport":
                if (!op.viewport) skipped.push({ index, type: op.type, reason: "missing viewport" });
                break;
            case "select_nodes": {
                const valid = (op.ids || []).filter((id) => before.nodes.some((node) => node.id === id));
                if (!valid.length) skipped.push({ index, type: op.type, reason: "no matching node ids" });
                break;
            }
            default:
                skipped.push({ index, type: (op as { type?: string }).type || "unknown", reason: "unknown op type" });
        }
    });

    return {
        applied: ops.length - skipped.length,
        skipped,
        createdNodeIds,
        createdConnectionIds,
        generationQueued,
    };
}

export const BUILTIN_AGENT_TOOLS = builtinAgentTools(true) as BuiltinAgentToolDefinition[];

export async function executeBuiltinAgentTool(
    call: BuiltinAgentToolCall,
    ctx: {
        canvasContext?: AgentCanvasContext | null;
        navigate: NavigateFunction;
        runtime?: BuiltinAgentToolRuntimeContext;
    },
): Promise<BuiltinAgentToolResult> {
    try {
        const parsed = call.arguments ? JSON.parse(call.arguments) : {};
        const args = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
        const result = await runBuiltinAgentTool(call.name, args, ctx.navigate, ctx.canvasContext, ctx.runtime);
        const ok = !(result && typeof result === "object" && "ok" in result && (result as { ok?: unknown }).ok === false);
        return {
            callId: call.id,
            name: call.name,
            ok,
            summary: summarizeBuiltinToolResult(call.name, result),
            result,
        };
    } catch (error) {
        const summary = error instanceof Error ? error.message : String(error);
        return { callId: call.id, name: call.name, ok: false, summary, result: { error: summary } };
    }
}

function summarizeBuiltinToolResult(name: string, result: unknown) {
    if (name === "creative_execute" && result && typeof result === "object") {
        const data = result as {
            ok?: boolean;
            actionId?: string;
            persistedPaths?: string[];
            error?: string;
            observations?: string[];
            meta?: { crew?: Array<{ titleZh?: string; role?: string }>; totalChapters?: number; purpose?: string };
        };
        const crew = (data.meta?.crew || []).map((step) => step.titleZh || step.role).filter(Boolean).join(" → ");
        if (data.ok) {
            const paths = (data.persistedPaths || []).slice(0, 4).join(", ");
            const note = (data.observations || [])[0];
            const base = crew
                ? `${data.actionId || "ok"} · ${crew}${paths ? ` · ${paths}` : ""}`
                : `${data.actionId || "ok"} · ${paths}`;
            return note ? `${base} · ${note}` : base;
        }
        // Lazy import avoided — keep mapping inline for cancel / confirm noise.
        const err = String(data.error || "creative_execute failed");
        if (err === "action_cancelled" || /^abort/i.test(err)) {
            return "操作已中断（可能点了停止或会话被切换）。可直接重试。";
        }
        if (err.startsWith("confirmation_required:")) {
            return `需要确认后才能执行：${err.slice("confirmation_required:".length)}`;
        }
        return err;
    }
    if (name === "use_skill" && result && typeof result === "object") {
        const skill = (result as { skill?: unknown }).skill;
        if (typeof skill === "string" && skill) return i18n.t("agent.eventMore.skillUsed", { name: skill });
    }
    if (name === "canvas_read_nodes" && result && typeof result === "object") {
        const count = ((result as { nodes?: unknown[] }).nodes || []).length;
        return i18n.t("agent.eventMore.nodesRead", { count });
    }
    if (name === "canvas_get_state" || name === "canvas_get_selection") {
        return i18n.t(name === "canvas_get_selection" ? "agent.eventMore.selectionRead" : "agent.eventMore.canvasRead");
    }
    if (name === "canvas_update_node_prompts" && result && typeof result === "object") {
        const data = result as { updated?: unknown[]; skipped?: unknown[] };
        const updated = Array.isArray(data.updated) ? data.updated.length : 0;
        const skipped = Array.isArray(data.skipped) ? data.skipped.length : 0;
        if (skipped) {
            return i18n.t("agent.eventMore.canvasOpsPartial", {
                applied: updated,
                skipped,
                defaultValue: `已更新 ${updated} 个提示词，跳过 ${skipped} 项`,
            });
        }
        return i18n.t("agent.eventMore.nodePromptsUpdated", {
            count: updated,
            defaultValue: `已更新 ${updated} 个节点提示词`,
        });
    }
    if (name === "canvas_apply_ops" && result && typeof result === "object") {
        const data = result as { applied?: number; skipped?: unknown[]; nodes?: number; connections?: number; generation?: { succeeded?: number; failed?: number; running?: number } };
        if (data.generation) {
            return i18n.t("agent.eventMore.generationWaited", {
                succeeded: data.generation.succeeded || 0,
                failed: data.generation.failed || 0,
                running: data.generation.running || 0,
                defaultValue: `生成结束：成功 ${data.generation.succeeded || 0}，失败 ${data.generation.failed || 0}`,
            });
        }
        if (typeof data.applied === "number") {
            const skipped = Array.isArray(data.skipped) ? data.skipped.length : 0;
            if (skipped) {
                return i18n.t("agent.eventMore.canvasOpsPartial", {
                    applied: data.applied,
                    skipped,
                    defaultValue: `已应用 ${data.applied} 项，跳过 ${skipped} 项`,
                });
            }
            return i18n.t("agent.eventMore.canvasOpsApplied", {
                count: data.applied,
                defaultValue: `已应用 ${data.applied} 项操作`,
            });
        }
    }
    if (name === "canvas_undo_ops") {
        return i18n.t("agent.eventMore.canvasOpsUndone", { defaultValue: "已撤销上一批画布操作" });
    }
    // Prefer a human summary over echoing the raw tool id under the title.
    if (result && typeof result === "object" && typeof (result as { summary?: unknown }).summary === "string") {
        const summary = String((result as { summary: string }).summary).trim();
        if (summary && summary !== name) return summary;
    }
    return "";
}
