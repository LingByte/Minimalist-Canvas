import { throwIfAborted } from "../abort";
import { artifactRevisionFromPaths, commitAtomicFileSet } from "../atomic-commit";
import type { ActionHandler, ActionResult, CapabilityId, HarnessActionId } from "../contracts";
import { createCrewRun, runCrewJson, runCrewWorker } from "../crew/run-worker";
import { persistCoverImage } from "../env";
import { extractJson } from "../json-extract";
import { emptyPlayWorld, normalizePlayWorld, playSnapshotPath, reducePlayStep, renderHud } from "../play-state";
import { resolveWorkRoot } from "../resolve-work";
import {
    connectStoryChoice,
    normalizeStoryGraph,
    removeStoryNode,
    snapshotGraphName,
    validateStoryGraph,
} from "../story-graph";

function base(
    capabilityId: CapabilityId,
    actionId: HarnessActionId,
    paths: string[],
    extra?: Partial<ActionResult>,
): ActionResult {
    return {
        ok: true,
        capabilityId,
        actionId,
        persistedPaths: paths,
        artifactRevision: artifactRevisionFromPaths(paths),
        ...extra,
    };
}

function fail(capabilityId: CapabilityId, actionId: HarnessActionId, error: string, extra?: Partial<ActionResult>): ActionResult {
    return { ok: false, capabilityId, actionId, persistedPaths: [], error, ...extra };
}

function workRoot(args: Record<string, unknown>, fallback: string): string {
    const id = String(args.workId || args.id || fallback).replace(/[^\w\u4e00-\u9fff-]+/g, "-");
    return id.startsWith("works/") ? id : `works/${id}`;
}

type PipelineCheckpoint = {
    stage: string;
    updatedAt: string;
    title: string;
    notes?: string[];
};

async function writeCheckpoint(env: Parameters<ActionHandler>[0], root: string, checkpoint: PipelineCheckpoint) {
    await env.files.writeText(`${root}/source/production-state.json`, JSON.stringify(checkpoint, null, 2));
}

/** Staged short: plan → draft → review → package (resumable via production-state). */
export const shortFictionRun: ActionHandler = async (env, args) => {
    const title = String(args.title || "无题短篇");
    const brief = String(args.brief || args.instruction || "");
    const root = workRoot(args, `short-${Date.now().toString(36)}`);
    const resumeOnly = String(args.stage || "all");
    env.onStage?.("short_fiction_run", title);
    const crew = createCrewRun();

    const statePath = `${root}/source/production-state.json`;
    let stage = "plan";
    if (await env.files.exists(statePath)) {
        try {
            stage = (JSON.parse(await env.files.readText(statePath)) as PipelineCheckpoint).stage || "plan";
        } catch {
            stage = "plan";
        }
    }

    const stages = ["plan", "draft", "review", "package"] as const;
    const startIdx = resumeOnly === "all" ? stages.indexOf(stage as (typeof stages)[number]) : stages.indexOf(resumeOnly as (typeof stages)[number]);
    const from = startIdx >= 0 ? startIdx : 0;

    let outlineMd = (await env.files.exists(`${root}/source/outline.md`)) ? await env.files.readText(`${root}/source/outline.md`) : "";
    let manuscript = (await env.files.exists(`${root}/source/manuscript.md`)) ? await env.files.readText(`${root}/source/manuscript.md`) : "";
    let reviewMd = (await env.files.exists(`${root}/source/review.md`)) ? await env.files.readText(`${root}/source/review.md`) : "";
    let salesMd = (await env.files.exists(`${root}/source/sales.md`)) ? await env.files.readText(`${root}/source/sales.md`) : "";
    let coverPrompt = (await env.files.exists(`${root}/final/cover-prompt.md`)) ? await env.files.readText(`${root}/final/cover-prompt.md`) : title;

    if (from <= 0) {
        throwIfAborted(env);
        env.onStage?.("short_plan", title);
        const plan = await runCrewJson<{ outlineMd?: string; beats?: string[]; premise?: string }>(
            env,
            crew,
            "short-writer",
            `阶段=plan。标题：${title}\n简报：${brief || "自由发挥完整短篇"}\n输出 JSON：outlineMd, beats[], premise。`,
        );
        if (!plan) return fail("short-fiction", "short_fiction_run", "plan stage failed");
        outlineMd = plan.outlineMd || [`# ${title}`, "", plan.premise || "", "", ...(plan.beats || []).map((b, i) => `${i + 1}. ${b}`)].join("\n");
        await writeCheckpoint(env, root, { stage: "draft", updatedAt: new Date().toISOString(), title, notes: plan.beats });
        await env.files.writeText(`${root}/source/outline.md`, outlineMd);
        await env.files.writeText(`${root}/work.json`, JSON.stringify({ profileId: "short-fiction", title, stage: "draft" }, null, 2));
    }

    if (from <= 1 && (resumeOnly === "all" || resumeOnly === "draft")) {
        throwIfAborted(env);
        env.onStage?.("short_draft", title);
        const draft = await runCrewJson<{ manuscriptMd?: string }>(
            env,
            crew,
            "short-writer",
            `阶段=draft。按大纲写完整短篇正文。\n标题：${title}\n字数目标：${String(args.chars || args.charsPerChapter || "3000-6000")}\n\n大纲：\n${outlineMd.slice(0, 8000)}\n\n输出 JSON：manuscriptMd。`,
        );
        if (!draft?.manuscriptMd) return fail("short-fiction", "short_fiction_run", "draft stage failed");
        manuscript = draft.manuscriptMd;
        await writeCheckpoint(env, root, { stage: "review", updatedAt: new Date().toISOString(), title });
        await env.files.writeText(`${root}/source/manuscript.md`, manuscript);
        await env.files.writeText(`${root}/source/manuscript.prev.md`, manuscript);
    }

    if (from <= 2 && (resumeOnly === "all" || resumeOnly === "review")) {
        throwIfAborted(env);
        env.onStage?.("short_review", title);
        const review = await runCrewJson<{ reviewMd?: string; issues?: string[]; pass?: boolean }>(
            env,
            crew,
            "auditor",
            `阶段=review。审稿短篇。\n大纲：\n${outlineMd.slice(0, 3000)}\n\n正文：\n${manuscript.slice(0, 12000)}\n\n输出 JSON：reviewMd, issues[], pass。`,
        );
        if (!review) return fail("short-fiction", "short_fiction_run", "review stage failed");
        reviewMd = review.reviewMd || (review.issues || []).map((i, n) => `${n + 1}. ${i}`).join("\n");
        await writeCheckpoint(env, root, { stage: "package", updatedAt: new Date().toISOString(), title, notes: review.issues });
        await env.files.writeText(`${root}/source/review.md`, reviewMd);
    }

    if (from <= 3 && (resumeOnly === "all" || resumeOnly === "package")) {
        throwIfAborted(env);
        env.onStage?.("short_package", title);
        const pack = await runCrewJson<{ salesMd?: string; coverPrompt?: string }>(
            env,
            crew,
            "short-writer",
            `阶段=package。输出销售包与封面提示。\n标题：${title}\n审稿：\n${reviewMd.slice(0, 3000)}\n正文头：\n${manuscript.slice(0, 2000)}\n输出 JSON：salesMd, coverPrompt。`,
        );
        if (!pack) return fail("short-fiction", "short_fiction_run", "package stage failed");
        salesMd = pack.salesMd || "";
        coverPrompt = pack.coverPrompt || title;
        await writeCheckpoint(env, root, { stage: "done", updatedAt: new Date().toISOString(), title });
    }

    const commit = await commitAtomicFileSet(env.files, [
        { path: `${root}/work.json`, content: JSON.stringify({ profileId: "short-fiction", title, stage: "done" }, null, 2) },
        { path: `${root}/source/outline.md`, content: outlineMd },
        { path: `${root}/source/manuscript.md`, content: manuscript },
        { path: `${root}/source/review.md`, content: reviewMd },
        { path: `${root}/source/sales.md`, content: salesMd },
        { path: `${root}/final/full.md`, content: manuscript },
        { path: `${root}/final/sales-package.md`, content: salesMd },
        { path: `${root}/final/cover-prompt.md`, content: coverPrompt },
        {
            path: `${root}/source/production-state.json`,
            content: JSON.stringify({ stage: "done", updatedAt: new Date().toISOString(), title }, null, 2),
        },
    ]);
    if (!commit.ok) return fail("short-fiction", "short_fiction_run", commit.error || "commit failed");
    return base("short-fiction", "short_fiction_run", commit.written, {
        workId: root,
        profileId: "short-fiction",
        meta: { crew: crew.trace, stages: ["plan", "draft", "review", "package"] },
        observations: ["Short fiction staged pipeline complete (plan→draft→review→package)."],
    });
};

export const shortFictionRevise: ActionHandler = async (env, args) => {
    const root = await resolveWorkRoot(env.files, args, { profileId: "short-fiction", prefix: "short-" });
    const basePath = root || `works/${String(args.workId || "").replace(/^works\//, "") || "unknown"}`;
    const manuscriptPath = `${basePath}/source/manuscript.md`;
    if (!(await env.files.exists(manuscriptPath))) {
        return fail("short-fiction", "short_fiction_revise", `Missing ${manuscriptPath}`);
    }
    throwIfAborted(env);
    const prev = await env.files.readText(manuscriptPath);
    const review = (await env.files.exists(`${basePath}/source/review.md`)) ? await env.files.readText(`${basePath}/source/review.md`) : "";
    const instruction = String(args.instruction || "按审稿意见整篇修订，保持结构完整");
    const crew = createCrewRun();
    const next = await runCrewJson<{ manuscriptMd?: string; reviewMd?: string }>(
        env,
        crew,
        "short-writer",
        `${instruction}\n\n审稿：\n${review.slice(0, 4000)}\n\n旧稿：\n${prev.slice(0, 14000)}\n\n输出 JSON：manuscriptMd, reviewMd。`,
    );
    if (!next?.manuscriptMd) return fail("short-fiction", "short_fiction_revise", "revise JSON failed");
    const commit = await commitAtomicFileSet(env.files, [
        { path: `${basePath}/source/manuscript.prev.md`, content: prev },
        { path: manuscriptPath, content: next.manuscriptMd },
        { path: `${basePath}/final/full.md`, content: next.manuscriptMd },
        ...(next.reviewMd ? [{ path: `${basePath}/source/review.md`, content: next.reviewMd }] : []),
        {
            path: `${basePath}/source/production-state.json`,
            content: JSON.stringify({ stage: "revised", updatedAt: new Date().toISOString() }, null, 2),
        },
    ]);
    if (!commit.ok) return fail("short-fiction", "short_fiction_revise", commit.error || "commit failed");
    return base("short-fiction", "short_fiction_revise", commit.written, { workId: basePath, meta: { crew: crew.trace } });
};

/** Script: beat sheet → script-spec → full script. */
export const scriptCreate: ActionHandler = async (env, args) => {
    const title = String(args.title || "未命名剧本");
    const root = workRoot(args, `script-${Date.now().toString(36)}`);
    const instruction = String(args.instruction || args.brief || "");
    const crew = createCrewRun();
    throwIfAborted(env);
    env.onStage?.("script_beats", title);
    const beats = await runCrewJson<{ beatSheetMd?: string; acts?: string[] }>(
        env,
        crew,
        "script-writer",
        `阶段=beats。标题：${title}\n需求：${instruction}\n输出 JSON：beatSheetMd, acts[]。`,
    );
    if (!beats) return fail("script", "script_create", "beats stage failed");
    throwIfAborted(env);
    env.onStage?.("script_spec", title);
    const spec = await runCrewJson<{ specMd?: string }>(
        env,
        crew,
        "script-writer",
        `阶段=spec。基于节拍写剧本规格。\n${beats.beatSheetMd || ""}\n输出 JSON：specMd。`,
    );
    if (!spec?.specMd) return fail("script", "script_create", "spec stage failed");
    throwIfAborted(env);
    env.onStage?.("script_draft", title);
    const draft = await runCrewJson<{ scriptMd?: string }>(
        env,
        crew,
        "script-writer",
        `阶段=draft。写完整剧本（场景标题+动作+对白）。\n规格：\n${spec.specMd.slice(0, 8000)}\n输出 JSON：scriptMd。`,
    );
    if (!draft?.scriptMd) return fail("script", "script_create", "draft stage failed");
    const commit = await commitAtomicFileSet(env.files, [
        { path: `${root}/work.json`, content: JSON.stringify({ profileId: "script", title, stage: "done" }, null, 2) },
        { path: `${root}/source/beat-sheet.md`, content: beats.beatSheetMd || (beats.acts || []).join("\n") },
        { path: `${root}/source/script-spec.md`, content: spec.specMd },
        { path: `${root}/source/script.md`, content: draft.scriptMd },
        {
            path: `${root}/source/production-state.json`,
            content: JSON.stringify({ stage: "done", updatedAt: new Date().toISOString(), title }, null, 2),
        },
    ]);
    if (!commit.ok) return fail("script", "script_create", commit.error || "commit failed");
    return base("script", "script_create", commit.written, {
        workId: root,
        profileId: "script",
        meta: { crew: crew.trace, stages: ["beats", "spec", "draft"] },
    });
};

/** Storyboard: outline → shot list → image prompts. */
export const storyboardCreate: ActionHandler = async (env, args) => {
    const title = String(args.title || "未命名分镜");
    const root = workRoot(args, `board-${Date.now().toString(36)}`);
    const crew = createCrewRun();
    throwIfAborted(env);
    env.onStage?.("storyboard_outline", title);
    const outline = await runCrewJson<{ outlineMd?: string }>(
        env,
        crew,
        "storyboard-artist",
        `阶段=outline。标题：${title}\n需求：${String(args.instruction || "")}\n输出 JSON：outlineMd。`,
    );
    if (!outline?.outlineMd) return fail("storyboard", "storyboard_create", "outline failed");
    throwIfAborted(env);
    env.onStage?.("storyboard_shots", title);
    const shots = await runCrewJson<{
        storyboardMd?: string;
        prompts?: Array<{ id: string; prompt: string; duration?: string }>;
    }>(
        env,
        crew,
        "storyboard-artist",
        `阶段=shots。把大纲拆成可拍分镜+生图提示。\n${outline.outlineMd.slice(0, 8000)}\n输出 JSON：storyboardMd, prompts[{id,prompt,duration}]。`,
    );
    if (!shots?.storyboardMd) return fail("storyboard", "storyboard_create", "shots failed");
    const mutations = [
        { path: `${root}/work.json`, content: JSON.stringify({ profileId: "storyboard", title, stage: "done" }, null, 2) },
        { path: `${root}/source/outline.md`, content: outline.outlineMd },
        { path: `${root}/source/storyboard.md`, content: shots.storyboardMd },
        {
            path: `${root}/source/production-state.json`,
            content: JSON.stringify({ stage: "done", updatedAt: new Date().toISOString(), title }, null, 2),
        },
    ];
    const prompts = shots.prompts?.length ? shots.prompts : [{ id: "shot-01", prompt: title }];
    for (const p of prompts) {
        mutations.push({
            path: `${root}/source/image-prompts/${p.id || "shot"}.md`,
            content: `${p.prompt || ""}${p.duration ? `\n\nduration: ${p.duration}` : ""}\n`,
        });
    }
    mutations.push({
        path: `${root}/source/shots.json`,
        content: JSON.stringify({ shots: prompts }, null, 2),
    });
    const commit = await commitAtomicFileSet(env.files, mutations);
    if (!commit.ok) return fail("storyboard", "storyboard_create", commit.error || "commit failed");
    return base("storyboard", "storyboard_create", commit.written, {
        workId: root,
        profileId: "storyboard",
        meta: { crew: crew.trace, shotCount: prompts.length },
    });
};

export const interactiveFilmCreate: ActionHandler = async (env, args) => {
    const title = String(args.title || "互动影游");
    const root = workRoot(args, `film-${Date.now().toString(36)}`);
    const crew = createCrewRun();
    throwIfAborted(env);
    const parsed = await runCrewJson<{ graph?: unknown; flags?: unknown }>(
        env,
        crew,
        "play-architect",
        `设计互动影游剧情树。输出 JSON：{graph:{startId,nodes:[{id,title,body}],edges:[{from,to,label}]},flags:object}\n标题：${title}\n需求：${String(args.instruction || "")}`,
    );
    if (!parsed) return fail("interactive-film", "interactive_film_create", "Invalid model JSON");
    const graph = normalizeStoryGraph(parsed.graph);
    const validation = validateStoryGraph(graph);
    const snap = snapshotGraphName(root, "create");
    const commit = await commitAtomicFileSet(env.files, [
        { path: `${root}/work.json`, content: JSON.stringify({ profileId: "interactive-film", title }, null, 2) },
        { path: `${root}/source/story-graph.json`, content: JSON.stringify(graph, null, 2) },
        { path: `${root}/source/flags.json`, content: JSON.stringify(parsed.flags || {}, null, 2) },
        { path: snap, content: JSON.stringify(graph, null, 2) },
        {
            path: `${root}/source/graph-validation.md`,
            content: `# 图校验\n\n- ok: ${validation.ok}\n${validation.issues.map((i) => `- ${i}`).join("\n")}\n`,
        },
    ]);
    if (!commit.ok) return fail("interactive-film", "interactive_film_create", commit.error || "commit failed");
    return base("interactive-film", "interactive_film_create", commit.written, {
        workId: root,
        profileId: "interactive-film",
        meta: { crew: crew.trace, validation },
        observations: validation.ok ? undefined : validation.issues,
    });
};

export const draftStructure: ActionHandler = async (env, args) => {
    const root = await resolveWorkRoot(env.files, args, { profileId: "interactive-film", prefix: "film-" });
    if (!root) return fail("interactive-film", "draft_structure", "还没有互动影游。请先创建剧情树。");
    const graphPath = `${root}/source/story-graph.json`;
    if (!(await env.files.exists(graphPath))) return fail("interactive-film", "draft_structure", "missing graph");
    throwIfAborted(env);
    const prev = await env.files.readText(graphPath);
    const crew = createCrewRun();
    const nextRaw = await runCrewWorker(
        env,
        crew,
        "play-architect",
        `扩展互动影游剧情树。只输出完整 graph JSON（含 startId/nodes/edges）。\n${String(args.instruction || "扩展主线分支")}\n\n${prev}`,
    );
    const graph = normalizeStoryGraph(JSON.parse(extractJson(nextRaw)));
    const validation = validateStoryGraph(graph);
    if (!validation.ok && args.force !== true) {
        return fail("interactive-film", "draft_structure", `graph invalid: ${validation.issues.join("; ")}`, {
            meta: { validation },
        });
    }
    const snap = snapshotGraphName(root, "draft");
    const commit = await commitAtomicFileSet(env.files, [
        { path: snap, content: prev },
        { path: graphPath, content: JSON.stringify(graph, null, 2) },
        {
            path: `${root}/source/graph-validation.md`,
            content: `# 图校验\n\n- ok: ${validation.ok}\n${validation.issues.map((i) => `- ${i}`).join("\n")}\n`,
        },
    ]);
    if (!commit.ok) return fail("interactive-film", "draft_structure", commit.error || "commit failed");
    return base("interactive-film", "draft_structure", commit.written, { workId: root, meta: { validation, crew: crew.trace } });
};

export const connectChoice: ActionHandler = async (env, args) => {
    const root = (await resolveWorkRoot(env.files, args, { profileId: "interactive-film", prefix: "film-" })) || String(args.workId || "");
    const from = String(args.from || "");
    const to = String(args.to || "");
    const label = String(args.label || "选择");
    if (!root || !from || !to) return fail("interactive-film", "connect_choice", "workId/from/to required");
    const graphPath = `${root}/source/story-graph.json`;
    const prev = await env.files.readText(graphPath);
    const graph = connectStoryChoice(normalizeStoryGraph(JSON.parse(prev)), from, to, label);
    const validation = validateStoryGraph(graph);
    await env.files.writeText(snapshotGraphName(root, "edge"), prev);
    await env.files.writeText(graphPath, JSON.stringify(graph, null, 2));
    return base("interactive-film", "connect_choice", [graphPath], { workId: root, meta: { validation } });
};

export const removeNode: ActionHandler = async (env, args) => {
    const root = (await resolveWorkRoot(env.files, args, { profileId: "interactive-film", prefix: "film-" })) || String(args.workId || "");
    const nodeId = String(args.nodeId || "");
    if (!root || !nodeId) return fail("interactive-film", "remove_node", "workId/nodeId required");
    const graphPath = `${root}/source/story-graph.json`;
    const prev = await env.files.readText(graphPath);
    const graph = removeStoryNode(normalizeStoryGraph(JSON.parse(prev)), nodeId);
    const validation = validateStoryGraph(graph);
    await env.files.writeText(snapshotGraphName(root, "remove"), prev);
    await env.files.writeText(graphPath, JSON.stringify(graph, null, 2));
    return base("interactive-film", "remove_node", [graphPath], { workId: root, meta: { validation } });
};

export const playStart: ActionHandler = async (env, args) => {
    const title = String(args.title || "开放世界");
    const root = workRoot(args, `play-${Date.now().toString(36)}`);
    const crew = createCrewRun();
    throwIfAborted(env);
    const parsed = await runCrewJson<{
        contractMd?: string;
        worldState?: unknown;
        openingNarration?: string;
        options?: string[];
        location?: string;
    }>(env, crew, "play-architect", `标题：${title}\n模式：${String(args.mode || "open")}\n设定：${String(args.instruction || "")}\n输出 JSON：contractMd, worldState{location,time,flags,inventory,relations,characters}, openingNarration, options[]。`);
    if (!parsed) return fail("interactive-world", "play_start", "Invalid model JSON");
    const world = normalizePlayWorld(parsed.worldState || emptyPlayWorld(parsed.location || "起点"));
    world.turn = 0;
    world.history = [];
    const narration = parsed.openingNarration || "";
    const options = parsed.options || [];
    const commit = await commitAtomicFileSet(env.files, [
        { path: `${root}/work.json`, content: JSON.stringify({ profileId: "interactive-world", title }, null, 2) },
        { path: `${root}/source/world-contract.md`, content: parsed.contractMd || "" },
        { path: `${root}/source/world-state.json`, content: JSON.stringify(world, null, 2) },
        {
            path: `${root}/source/last-step.json`,
            content: JSON.stringify({ narration, options, turn: 0 }, null, 2),
        },
        { path: `${root}/source/hud.md`, content: renderHud(world, narration, options) },
        { path: playSnapshotPath(root, 0), content: JSON.stringify({ world, narration, options }, null, 2) },
    ]);
    if (!commit.ok) return fail("interactive-world", "play_start", commit.error || "commit failed");
    return base("interactive-world", "play_start", commit.written, {
        workId: root,
        profileId: "interactive-world",
        meta: { options, narration, crew: crew.trace, turn: 0 },
    });
};

export const playStep: ActionHandler = async (env, args) => {
    const root = await resolveWorkRoot(env.files, args, { profileId: "interactive-world", prefix: "play-" });
    const action = String(args.action || args.instruction || "");
    if (!root) return fail("interactive-world", "play_step", "还没有 Play 世界。请先点「开始 Play」。");
    if (!action.trim()) return fail("interactive-world", "play_step", "action required");
    const statePath = `${root}/source/world-state.json`;
    const contractPath = `${root}/source/world-contract.md`;
    if (!(await env.files.exists(statePath))) return fail("interactive-world", "play_step", "missing world-state");
    throwIfAborted(env);
    const prev = normalizePlayWorld(JSON.parse(await env.files.readText(statePath)));
    const contract = (await env.files.exists(contractPath)) ? await env.files.readText(contractPath) : "";
    const crew = createCrewRun();
    const parsed = await runCrewJson<{
        worldState?: unknown;
        narration?: string;
        options?: string[];
        flagOps?: Record<string, boolean | number | string>;
        inventoryAdd?: string[];
        inventoryRemove?: string[];
        location?: string;
        time?: string;
    }>(
        env,
        crew,
        "play-turn",
        `玩家行动：${action}\n\n契约：\n${contract.slice(0, 4000)}\n\n状态：\n${JSON.stringify(prev).slice(0, 6000)}\n\n输出 JSON：worldState?, narration, options[], flagOps?, inventoryAdd?, inventoryRemove?, location?, time?。保持 version/history 可由主机合并。`,
    );
    if (!parsed) return fail("interactive-world", "play_step", "Invalid model JSON");
    const stepped = reducePlayStep(prev, action, parsed);
    const commit = await commitAtomicFileSet(env.files, [
        { path: playSnapshotPath(root, prev.turn), content: JSON.stringify({ world: prev, action }, null, 2) },
        { path: statePath, content: JSON.stringify(stepped.worldState, null, 2) },
        {
            path: `${root}/source/last-step.json`,
            content: JSON.stringify(
                { narration: stepped.narration, options: stepped.options, action, turn: stepped.worldState.turn },
                null,
                2,
            ),
        },
        { path: `${root}/source/hud.md`, content: renderHud(stepped.worldState, stepped.narration, stepped.options) },
        { path: playSnapshotPath(root, stepped.worldState.turn), content: JSON.stringify(stepped, null, 2) },
    ]);
    if (!commit.ok) return fail("interactive-world", "play_step", commit.error || "commit failed");
    return base("interactive-world", "play_step", commit.written, {
        workId: root,
        meta: { narration: stepped.narration, options: stepped.options, turn: stepped.worldState.turn, crew: crew.trace },
    });
};

async function adaptationCreate(
    env: Parameters<ActionHandler>[0],
    args: Record<string, unknown>,
    actionId: "fanfic_create" | "spinoff_create" | "imitation_create" | "continuation_import",
    mode: string,
): Promise<ActionResult> {
    const title = String(args.title || mode);
    const fanficMode = String(args.mode || args.fanficMode || "canon");
    const sourcePath = String(args.sourcePath || args.from || "");
    let source = "";
    if (sourcePath && (await env.files.exists(sourcePath))) {
        source = await env.files.readText(sourcePath);
    } else if (args.sourceText) {
        source = String(args.sourceText);
    }
    const root = workRoot(args, `${mode}-${Date.now().toString(36)}`);
    const crew = createCrewRun();
    throwIfAborted(env);
    env.onStage?.("adaptation_canon", mode);
    const canon = await runCrewJson<{ canonDigestMd?: string; constraints?: string[] }>(
        env,
        crew,
        "adaptation-editor",
        `阶段=canon-digest。形态：${mode}/${fanficMode}\n母本：\n${source.slice(0, 10000) || "（未提供，标注待绑定）"}\n输出 JSON：canonDigestMd, constraints[]。`,
    );
    throwIfAborted(env);
    env.onStage?.("adaptation_outline", mode);
    const parsed = await runCrewJson<{ briefMd?: string; outlineMd?: string; chapter1Md?: string; lineageNotes?: string }>(
        env,
        crew,
        "adaptation-editor",
        `标题：${title}\n形态：${mode}\n同人子模式：${fanficMode}\n指令：${String(args.instruction || "")}\n约束：${JSON.stringify(canon?.constraints || [])}\nCanon：\n${(canon?.canonDigestMd || "").slice(0, 6000)}\n输出 JSON：briefMd, outlineMd, chapter1Md, lineageNotes。`,
    );
    if (!parsed) return fail("adaptation", actionId, "Invalid model JSON");
    const commit = await commitAtomicFileSet(env.files, [
        {
            path: `${root}/work.json`,
            content: JSON.stringify(
                {
                    profileId: "workspace-default",
                    title,
                    lineage: { mode, fanficMode, sourcePath, sourceChars: source.length },
                },
                null,
                2,
            ),
        },
        { path: `${root}/source/lineage.md`, content: parsed.lineageNotes || `mode=${mode}\nfanficMode=${fanficMode}\nsource=${sourcePath}` },
        { path: `${root}/source/canon-digest.md`, content: canon?.canonDigestMd || "" },
        { path: `${root}/source/brief.md`, content: parsed.briefMd || "" },
        { path: `${root}/source/outline.md`, content: parsed.outlineMd || "" },
        { path: `${root}/source/chapters/chapter-01.md`, content: parsed.chapter1Md || "" },
        {
            path: `${root}/source/production-state.json`,
            content: JSON.stringify({ stage: "seeded", updatedAt: new Date().toISOString(), title, mode }, null, 2),
        },
    ]);
    if (!commit.ok) return fail("adaptation", actionId, commit.error || "commit failed");
    return base("adaptation", actionId, commit.written, { workId: root, meta: { crew: crew.trace, fanficMode } });
}

export const fanficCreate: ActionHandler = (env, args) => adaptationCreate(env, args, "fanfic_create", "fanfic");
export const spinoffCreate: ActionHandler = (env, args) => adaptationCreate(env, args, "spinoff_create", "spinoff");
export const imitationCreate: ActionHandler = (env, args) => adaptationCreate(env, args, "imitation_create", "imitation");
export const continuationImport: ActionHandler = (env, args) =>
    adaptationCreate(env, args, "continuation_import", "continuation");

export const translationCreate: ActionHandler = async (env, args) => {
    const title = String(args.title || "translation");
    const targetLang = String(args.targetLang || args.lang || "en");
    const sourcePath = String(args.sourcePath || "");
    const root = workRoot(args, `tr-${Date.now().toString(36)}`);
    let source = String(args.sourceText || "");
    if (!source && sourcePath && (await env.files.exists(sourcePath))) source = await env.files.readText(sourcePath);

    const segments = chunkSegments(source || "（空源文）");
    const glossaryPath = `${root}/source/glossary.json`;
    let glossary: Record<string, string> = {};
    if (await env.files.exists(glossaryPath)) {
        try {
            glossary = JSON.parse(await env.files.readText(glossaryPath)) as Record<string, string>;
        } catch {
            glossary = {};
        }
    }
    const translated: string[] = [];
    const donePath = `${root}/source/segments`;
    const crew = createCrewRun();
    const progressPath = `${root}/source/progress.json`;

    for (let i = 0; i < segments.length; i++) {
        throwIfAborted(env, `translation cancelled at segment ${i + 1}`);
        const segFile = `${donePath}/${String(i + 1).padStart(3, "0")}.md`;
        if (await env.files.exists(segFile)) {
            translated.push(await env.files.readText(segFile));
            continue;
        }
        env.onStage?.("translation", `segment ${i + 1}/${segments.length}`);
        const parsed = await runCrewJson<{ text?: string; glossaryDelta?: Record<string, string> }>(
            env,
            crew,
            "translator",
            `目标语言：${targetLang}\n术语表：${JSON.stringify(glossary)}\n\n原文：\n${segments[i]}\n输出 JSON：text, glossaryDelta。`,
        );
        if (!parsed) return fail("translation", "translation_create", `segment ${i + 1} failed`);
        glossary = { ...glossary, ...(parsed.glossaryDelta || {}) };
        const text = parsed.text || "";
        await env.files.writeText(segFile, text);
        await env.files.writeText(glossaryPath, JSON.stringify(glossary, null, 2));
        await env.files.writeText(
            progressPath,
            JSON.stringify({ done: i + 1, total: segments.length, updatedAt: new Date().toISOString() }, null, 2),
        );
        translated.push(text);
    }

    const commit = await commitAtomicFileSet(env.files, [
        {
            path: `${root}/work.json`,
            content: JSON.stringify({ profileId: "translation", title, targetLang, sourcePath, segments: segments.length }, null, 2),
        },
        { path: glossaryPath, content: JSON.stringify(glossary, null, 2) },
        { path: `${root}/source/translation.md`, content: translated.join("\n\n") },
        { path: `${root}/source/source.md`, content: source },
        { path: progressPath, content: JSON.stringify({ done: segments.length, total: segments.length, status: "done" }, null, 2) },
    ]);
    if (!commit.ok) return fail("translation", "translation_create", commit.error || "commit failed");
    return base("translation", "translation_create", commit.written, {
        workId: root,
        profileId: "translation",
        meta: { segments: segments.length, glossaryTerms: Object.keys(glossary).length, crew: crew.trace },
    });
};

export const generateCover: ActionHandler = async (env, args) => {
    const title = String(args.title || "封面");
    const root = String(args.workId || workRoot(args, `cover-${Date.now().toString(36)}`));
    const normalizedRoot = root.startsWith("works/") ? root : root.includes("/") ? root : `works/${root}`;
    const brief = String(args.instruction || args.brief || title);
    const crew = createCrewRun();
    throwIfAborted(env);
    const prompt = (await runCrewWorker(env, crew, "cover-artist", `为「${title}」写可直接生图的封面提示词。\n${brief}`)).trim();
    const promptPath = `${normalizedRoot}/source/cover-prompt.md`;
    const written = [promptPath];
    await env.files.writeText(promptPath, prompt);
    await env.files.writeText(
        `${normalizedRoot}/work.json`,
        JSON.stringify({ profileId: "visual-asset", title }, null, 2),
    );
    written.push(`${normalizedRoot}/work.json`);

    const observations: string[] = ["Cover prompt persisted."];
    if (args.skipImage !== true && env.generateImage) {
        env.onStage?.("cover_image", title);
        throwIfAborted(env);
        const image = await env.generateImage(prompt, env.signal);
        if (image?.dataUrl) {
            const imagePath = `${normalizedRoot}/source/cover.png`;
            const imageWritten = await persistCoverImage(env.files, imagePath, image.dataUrl);
            written.push(...imageWritten);
            observations.push(`Cover image written (${imageWritten.join(", ")}).`);
        } else {
            observations.push("Image channel unavailable or failed; prompt-only this run.");
        }
    } else {
        observations.push("skipImage set or no generateImage hook; prompt-only.");
    }

    return base("visual", "generate_cover", written, {
        workId: normalizedRoot,
        profileId: "visual-asset",
        observations,
        meta: { prompt, crew: crew.trace },
    });
};

function chunkSegments(text: string, max = 1800): string[] {
    const parts = text.split(/\n{2,}/);
    const out: string[] = [];
    let buf = "";
    for (const p of parts) {
        if ((buf + "\n\n" + p).length > max && buf) {
            out.push(buf);
            buf = p;
        } else {
            buf = buf ? `${buf}\n\n${p}` : p;
        }
    }
    if (buf) out.push(buf);
    return out.length ? out : [text];
}
