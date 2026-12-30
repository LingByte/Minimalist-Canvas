import type { CanvasAgentSnapshot } from "@canvas/lib/canvas/canvas-agent-ops";
import { normalizeStoryboard } from "@canvas/lib/canvas/canvas-storyboard";
import { selectedBuiltinSkillPrompt } from "@canvas/stores/use-builtin-skill-store";
import { CanvasNodeType, type CanvasNodeData, type StoryboardData } from "@canvas/types/canvas";

const MAX_NODE_SUMMARY = 48;
const MAX_TEXT_CHARS = 180;
const MAX_STORYBOARD_ROWS = 12;
const MAX_SHOT_PLOT_CHARS = 96;

const MAX_PAGE_SIZE = 100;
const MAX_CONNECTIONS = 80;
const MAX_INDEX_NODES = 400;
const READ_BUDGET = 30_000;
const MEDIA_TYPES = new Set<string>([CanvasNodeType.Image, CanvasNodeType.Video, CanvasNodeType.Audio]);

export type CanvasQuery = {
    selectionOnly?: boolean;
    limit?: number;
    offset?: number;
    nodeType?: string;
    query?: string;
    emptyPrompt?: boolean;
    nodeIds?: string[];
    /** Put selected nodes first and append a light index of the rest. */
    overview?: boolean;
};

const rawPrompt = (node: CanvasNodeData) => String(node.metadata?.composerContent || node.metadata?.prompt || "");
const rawContent = (node: CanvasNodeData) => {
    const content = String(node.metadata?.content || "");
    // Media payloads and data URLs are useless to the model.
    return MEDIA_TYPES.has(node.type) || content.startsWith("data:") ? "" : content;
};

/** Compact canvas snapshot for system prompt / tool results (keeps token budget under control). */
export function compactCanvasSnapshot(snapshot: CanvasAgentSnapshot | null | undefined, options: CanvasQuery = {}) {
    if (!snapshot) return { available: false as const, reason: "Canvas is not open" };
    const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(options.limit || MAX_NODE_SUMMARY)));
    const offset = Math.max(0, Math.floor(options.offset || 0));
    const selected = new Set(snapshot.selectedNodeIds || []);
    const ids = options.nodeIds?.length ? new Set(options.nodeIds) : null;
    const type = (options.nodeType || "").trim().toLowerCase();
    const query = (options.query || "").trim().toLowerCase();
    const filtered = Boolean(options.selectionOnly || ids || type || query || options.emptyPrompt);
    let sourceNodes = snapshot.nodes.filter(
        (node) =>
            (!options.selectionOnly || selected.has(node.id)) &&
            (!ids || ids.has(node.id)) &&
            (!type || node.type.toLowerCase() === type) &&
            (!options.emptyPrompt || !rawPrompt(node).trim()) &&
            (!query || `${node.title || ""}\n${rawPrompt(node)}\n${rawContent(node)}`.toLowerCase().includes(query)),
    );
    const large = sourceNodes.length > limit;
    if (options.overview && large && selected.size) {
        sourceNodes = [...sourceNodes.filter((node) => selected.has(node.id)), ...sourceNodes.filter((node) => !selected.has(node.id))];
    }
    const page = sourceNodes.slice(offset, offset + limit);
    const end = offset + page.length;
    const truncated = end < sourceNodes.length;
    const pageIds = new Set(page.map((node) => node.id));
    const connections =
        filtered || large ? snapshot.connections.filter((conn) => pageIds.has(conn.fromNodeId) || pageIds.has(conn.toNodeId)) : snapshot.connections;
    const typeCounts: Record<string, number> = {};
    for (const node of snapshot.nodes) typeCounts[node.type] = (typeCounts[node.type] || 0) + 1;
    const rest = options.overview && truncated ? sourceNodes.slice(end, end + MAX_INDEX_NODES) : [];
    return {
        available: true as const,
        projectId: snapshot.projectId,
        title: snapshot.title,
        nodeCount: snapshot.nodes.length,
        connectionCount: snapshot.connections.length,
        selectedNodeIds: snapshot.selectedNodeIds,
        viewport: snapshot.viewport,
        truncated,
        ...(large || filtered || offset
            ? {
                  typeCounts,
                  matchedCount: sourceNodes.length,
                  offset,
                  ...(truncated
                      ? {
                            nextOffset: options.overview ? undefined : end,
                            hint: options.overview
                                ? "Only part of the canvas is detailed here. Use canvas_get_state with nodeType/query/emptyPrompt/offset to find any node yourself."
                                : `More nodes match. Call again with the same filters and offset=${end}.`,
                        }
                      : {}),
              }
            : {}),
        nodes: page.map(compactNode),
        ...(rest.length
            ? {
                  otherNodes: rest.map((node) => ({
                      id: node.id,
                      type: node.type,
                      title: node.title,
                      ...(rawPrompt(node).trim() ? { hasPrompt: true } : {}),
                  })),
              }
            : {}),
        connections: connections.slice(0, MAX_CONNECTIONS).map((conn) => ({
            id: conn.id,
            from: conn.fromNodeId,
            to: conn.toNodeId,
        })),
        ...(connections.length > MAX_CONNECTIONS ? { connectionsTruncated: true } : {}),
    };
}

/** Full text of specific nodes, sharing one character budget per call. */
export function readCanvasNodes(snapshot: CanvasAgentSnapshot, nodeIds: string[], offset = 0) {
    const byId = new Map(snapshot.nodes.map((node) => [node.id, node]));
    const found = [...new Set(nodeIds)].map((id) => byId.get(id)).filter((node): node is CanvasNodeData => Boolean(node));
    const start = Math.max(0, Math.floor(offset || 0));
    const budget = Math.max(1000, Math.floor(READ_BUDGET / Math.max(1, found.length)));
    const slice = (value: string) => ({ text: value.slice(start, start + budget), totalChars: value.length });
    return {
        nodes: found.map((node) => {
            const meta = node.metadata || {};
            const prompt = rawPrompt(node);
            const content = rawContent(node);
            const longest = Math.max(prompt.length, content.length);
            return {
                id: node.id,
                type: node.type,
                title: node.title,
                status: meta.status,
                model: meta.model,
                prompt: slice(prompt).text,
                ...(content && content !== prompt ? { content: slice(content).text } : {}),
                ...(MEDIA_TYPES.has(node.type) ? { hasMedia: Boolean(meta.content) } : {}),
                ...(node.type === CanvasNodeType.Script ? { storyboardRows: normalizeStoryboard(meta.storyboard).rows } : {}),
                ...(longest > start + budget ? { totalChars: longest, nextOffset: start + budget } : {}),
                upstream: snapshot.connections.filter((conn) => conn.toNodeId === node.id).map((conn) => conn.fromNodeId),
                downstream: snapshot.connections.filter((conn) => conn.fromNodeId === node.id).map((conn) => conn.toNodeId),
            };
        }),
        missing: nodeIds.filter((id) => !byId.has(id)),
    };
}

export type BuiltinAgentPromptOptions = {
    workspaceMode?: "canvas" | "editor";
    projectKind?: "novel" | "video" | string;
    projectId?: string;
    threadFocus?: { workId?: string; chapterPath?: string; profileId?: string };
    profileSkillGuidance?: string;
};

export function buildBuiltinAgentSystemPrompt(
    snapshot: CanvasAgentSnapshot | null | undefined,
    options?: BuiltinAgentPromptOptions,
) {
    const skillPrompt = selectedBuiltinSkillPrompt().trim();
    if (options?.workspaceMode === "editor") {
        return buildCreativeEditorSystemPrompt(options, skillPrompt);
    }
    const state = compactCanvasSnapshot(snapshot, { overview: true });
    return [
        "You are 至简画布, the built-in script / storyboard harness agent inside Minimalist Canvas.",
        "Default mission: turn user ideas into structured screenplays on the canvas, then optional image/video generation.",
        "CRITICAL: Canvas/world changes ONLY happen via tools. Text that claims you updated/created/deleted nodes without a successful tool call in THIS turn is a lie — do not do that.",
        "Workflow: think → CALL TOOLS → observe tool JSON → reply briefly in the user's language (default Chinese).",
        "If the user asks to create/update/fill/rewrite/optimize/delete/connect/generate on the canvas, your FIRST action must be a tool call (usually canvas_get_state, then canvas_update_node_prompts / canvas_apply_ops / run_generation).",
        "Never paste long prompt drafts into chat as a substitute for writing them onto nodes.",
        "",
        "Script harness stages (use update_plan for multi-step work):",
        "1) Clarify genre, length, tone, and cast if missing.",
        "2) Outline story + characters (short).",
        "3) Create or update ONE Script node (nodeType 'script') with metadata.storyboard.rows[].",
        "4) Optionally create Image nodes / connect them / run_generation for key shots. run_generation waits until each job succeeds or fails.",
        "5) Video generation is optional—suggest it after images exist; do not force a full video run unless asked.",
        "",
        "Script node contract:",
        "- Prefer nodeType 'script' over many loose text nodes for storyboards.",
        "- metadata.storyboard.rows[] items: {id?, shotNumber, durationSeconds, plotDescription, imageNodeId?, videoNodeId?}.",
        "- Fill plotDescription with concrete shot action, dialogue hints, and camera intent.",
        "- For shot images: add image nodes with metadata.prompt (or composerContent) derived from the shot plot, connect Script→Image, set row.imageNodeId, then run_generation on those image node ids.",
        "- run_generation and workbench_* generate wait until success or failure and return the outcome. Continue from that result: retry failures, then do the next shots. Do not end the turn just because generation started. generation_get_status is only for leftover checks.",
        "- If the user only asks to create an image/video/audio/text node (empty placeholder), call canvas_apply_ops with add_node only. Do NOT call run_generation unless they explicitly ask to generate content.",
        "- To fill / rewrite / optimize prompts on EXISTING nodes: MUST call canvas_update_node_prompts with real nodeIds from canvas_get_state. Batch target nodes in items[].",
        "- Write in small batches: at most 15 nodes per canvas_update_node_prompts or canvas_apply_ops call, and only one such call per response. Wait for its result, then continue with the next batch until every target is done. Do not stop early or ask for confirmation between batches. Use update_plan to show progress on large jobs.",
        "- Do not claim prompts were updated unless canvas_update_node_prompts / canvas_apply_ops returned updated node ids.",
        "- Prefer placing new nodes near the current viewport center when position is unspecified.",
        "- Never invent node IDs; call canvas_get_state first when unsure.",
        "- canvas_get_state / apply_ops return compact summaries (including storyboard row digests), not raw media payloads.",
        "- Large canvases are paged. Find nodes yourself with canvas_get_state filters (nodeType, query, emptyPrompt, nodeIds) and follow nextOffset until you have them all. Never ask the user to select nodes just because a list was truncated.",
        "- Use canvas_get_selection when the user refers to selected nodes. Excerpts are cut at 180 characters; call canvas_read_nodes before summarizing or rewriting existing text.",
        "- After tools succeed, summarize ONLY what the tool results show (updated/skipped counts and node titles). Never invent success.",
        "- In user-facing replies, refer to nodes by title. Do not show internal node ids unless the user explicitly asks for them.",
        "- Stay on the current canvas. Never navigate, never call site_navigate, and never leave this page. For canvas image/video work, update node models/prompts and run_generation. Use workbench_* only when the user explicitly asks to generate in the image/video studio; those tools must not switch pages.",
        "",
        "Keep replies concise. Do not open with a generic capability list unless the user asks what you can do.",
        skillPrompt ? `\nActive skill instructions:\n${skillPrompt}` : "",
        "",
        "Current canvas context (compact JSON):",
        JSON.stringify(state),
    ]
        .filter((line) => line !== "")
        .join("\n");
}

function buildCreativeEditorSystemPrompt(options: BuiltinAgentPromptOptions, skillPrompt: string) {
    const kind = options.projectKind || "novel";
    return [
        "You are 至简画布, the Creative Harness agent inside Minimalist Canvas Editor.",
        "Disk files are the source of truth. Chat text is never proof that a chapter/work was written.",
        "CRITICAL: Creation and mutation ONLY via tools — especially creative_execute. Do not pretend settle/write succeeded without ActionResult.ok and persistedPaths.",
        "Workflow: think → CALL TOOLS → observe JSON → reply briefly in the user's language (default Chinese).",
        "",
        kind === "novel"
            ? [
                  "Long-form novel contract (.minimalist ledger + chapters/):",
                  "PRIMARY: For multi-step goals (从零开书、连写 N 章、写到第 N 章、开书并审稿/润色), call creative_execute action=run_novel_pipeline once.",
                  "  args: { count (1-5 sync), brief|instruction, title?, genre?, review?: true, polish?: true }.",
                  "  Pipeline = create_book if foundation missing → write_chapters×N (crew inside) → optional review_chapter → optional revise_chapter polish.",
                  "  count>5: use schedule_write instead (or ask). Never tell the user to click 创作动作 buttons.",
                  "Single-step maintenance still OK:",
                  "1) create_book — foundation only.",
                  "2) write_chapters — 多代理接力：规划 → 编排 → 写作 → 结算 → 审稿观察 → 校验（审稿不改稿）。",
                  "3) review_chapter — observations only.",
                  "4) revise_chapter — modes: spot-fix|polish|rewrite|rework|anti-detect; rewrite/rework re-settle.",
                  "5) resync_chapter_state — re-settle from latest prose.",
                  "6) forecast_branches — 2-5 条未来分支，只写候选计划，不改正史。",
                  "7) revise_foundation / import_story / market_research / export_manuscript — 地基修订、拆稿、调研、导出。",
                  "8) crew_roundtable / spawn_crew_worker(roles[]) — 多个隔离子 Agent 并行，再由合成代理汇总；不改正文。",
                  "9) detect_aigc / style_analyze / style_import / schedule_write / analytics_snapshot / select_forecast_branch / apply_forecast_to_focus / book_status / recover_chapter。",
                  "Settler hookOps are validated in-process: unknown hook ids fail the action; new hooks go through add[].",
                  "Sub-agents are isolated workers (own session, optional own model, visible trajectory). Never inherit parent chat.",
                  "Read ledger with workspace_read_file before advising; use update_plan for multi-step work.",
              ].join("\n")
            : "Use creative_execute for production actions appropriate to this project kind; use workspace_* for file I/O.",
        "",
        "Other creative_execute actions (full InkOS-parity surface): short_fiction_run/revise, script_create, storyboard_create,",
        "interactive_film_create / draft_structure / connect_choice / remove_node, play_start / play_step,",
        "fanfic_create / spinoff_create / imitation_create / continuation_import, translation_create, generate_cover.",
        "",
        "Skills inject methods only; they never grant write permission beyond harness actions.",
        "Keep replies concise. Summarize only what tool results show.",
        skillPrompt ? `\nActive skill instructions:\n${skillPrompt}` : "",
        options.profileSkillGuidance
            ? `\nForced profile skills (methods only — no write rights; do not skip):\n${options.profileSkillGuidance}`
            : "",
        "",
        `Editor context: projectId=${options.projectId || "unknown"} kind=${kind} chapter=${options.threadFocus?.chapterPath || "unset"} workId=${options.threadFocus?.workId || "default"}`,
    ]
        .filter((line) => line !== "")
        .join("\n");
}

function compactNode(node: CanvasNodeData) {
    const metadata = node.metadata || {};
    const prompt = truncate(String(metadata.composerContent || metadata.prompt || ""), MAX_TEXT_CHARS);
    const content = truncate(rawContent(node), MAX_TEXT_CHARS);
    const base = {
        id: node.id,
        type: node.type,
        title: node.title,
        x: Math.round(node.position.x),
        y: Math.round(node.position.y),
        w: Math.round(node.width),
        h: Math.round(node.height),
        status: metadata.status,
        mode: metadata.generationMode,
        model: metadata.model,
        workflowKind: metadata.workflowKind,
        prompt: prompt || undefined,
        content: content && content !== prompt ? content : undefined,
        hasMedia: MEDIA_TYPES.has(node.type) ? Boolean(metadata.content) : undefined,
        // Legacy alias so older skills still see a text excerpt.
        text: prompt || content || undefined,
    };
    if (node.type !== CanvasNodeType.Script) return base;
    return {
        ...base,
        storyboard: compactStoryboard(metadata.storyboard),
    };
}

function compactStoryboard(data?: StoryboardData | null) {
    const storyboard = normalizeStoryboard(data);
    const rows = storyboard.rows.slice(0, MAX_STORYBOARD_ROWS).map((row) => ({
        shot: row.shotNumber,
        duration: row.durationSeconds,
        plot: truncate(row.plotDescription || "", MAX_SHOT_PLOT_CHARS) || undefined,
        imageNodeId: row.imageNodeId || undefined,
        videoNodeId: row.videoNodeId || undefined,
    }));
    return {
        rowCount: storyboard.rows.length,
        truncated: storyboard.rows.length > MAX_STORYBOARD_ROWS,
        rows,
    };
}

function truncate(value: string, max: number) {
    const text = value.replace(/\s+/g, " ").trim();
    if (text.length <= max) return text;
    return `${text.slice(0, max - 1)}…`;
}
