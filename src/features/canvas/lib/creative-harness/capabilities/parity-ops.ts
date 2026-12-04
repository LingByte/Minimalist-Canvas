import { syncPathsIntoArtifacts } from "../artifact-revisions";
import { artifactRevisionFromPaths, commitAtomicFileSet } from "../atomic-commit";
import { splitImportedChapters } from "../chapter-split";
import type { ActionHandler, ActionResult, HarnessEnvironment } from "../contracts";
import { createCrewRun, runCrewJson, runCrewWorker } from "../crew/run-worker";
import { persistCoverImage } from "../env";
import { ensureNovelContinuityLedger } from "../ledger-ensure";
import { chapterPath, LONGFORM } from "../paths";
import { normalizePlayWorld, playSnapshotPath, renderHud } from "../play-state";
import { resolveWorkRoot } from "../resolve-work";
import { buildMaterialIndexMeta } from "../retrieval/bm25";
import { nextChapterNumber, reviseChapter } from "./longform";

function fail(actionId: ActionResult["actionId"], error: string, extra?: Partial<ActionResult>): ActionResult {
    return { ok: false, capabilityId: extra?.capabilityId || "longform", actionId, persistedPaths: [], error, ...extra };
}

function ok(actionId: ActionResult["actionId"], paths: string[], extra?: Partial<ActionResult>): ActionResult {
    return {
        ok: true,
        capabilityId: extra?.capabilityId || "longform",
        actionId,
        persistedPaths: paths,
        artifactRevision: extra?.artifactRevision || artifactRevisionFromPaths(paths),
        ...extra,
    };
}

async function okSynced(
    env: HarnessEnvironment,
    actionId: ActionResult["actionId"],
    paths: string[],
    extra?: Partial<ActionResult>,
): Promise<ActionResult> {
    let revisionId = extra?.artifactRevision;
    try {
        const synced = await syncPathsIntoArtifacts(env.files, paths);
        revisionId = synced.primaryRevisionId || revisionId;
    } catch {
        // keep stamp
    }
    return ok(actionId, paths, { ...extra, artifactRevision: revisionId || artifactRevisionFromPaths(paths) });
}

async function readOptional(env: Parameters<ActionHandler>[0], path: string) {
    if (!(await env.files.exists(path))) return "";
    return env.files.readText(path);
}

const TRUTH_FILES = new Set<string>([
    LONGFORM.outline,
    LONGFORM.worldView,
    LONGFORM.writingRules,
    LONGFORM.currentState,
    LONGFORM.hooks,
    LONGFORM.summaries,
    LONGFORM.authorIntent,
    LONGFORM.currentFocus,
    LONGFORM.styleSample,
]);

export const setAuthorIntent: ActionHandler = async (env, args) => {
    const text = String(args.text || args.instruction || "").trim();
    if (!text) return fail("set_author_intent", "text required");
    await env.files.writeText(LONGFORM.authorIntent, `# 作者意图\n\n${text}\n`);
    return ok("set_author_intent", [LONGFORM.authorIntent]);
};

export const setCurrentFocus: ActionHandler = async (env, args) => {
    const text = String(args.text || args.instruction || "").trim();
    if (!text) return fail("set_current_focus", "text required");
    await env.files.writeText(LONGFORM.currentFocus, `# 当前焦点\n\n${text}\n`);
    return ok("set_current_focus", [LONGFORM.currentFocus]);
};

export const writeTruthFile: ActionHandler = async (env, args) => {
    const path = String(args.path || "");
    const content = String(args.content ?? args.text ?? "");
    if (!path || (!TRUTH_FILES.has(path) && !path.startsWith(".minimalist/volumes/"))) {
        return fail("write_truth_file", "path must be a governed truth file");
    }
    if (!content.trim()) return fail("write_truth_file", "content required");
    await env.files.writeText(path, content);
    return ok("write_truth_file", [path]);
};

export const patchChapterText: ActionHandler = async (env, args) => {
    const n = Number(args.chapterNumber);
    const find = String(args.find || args.from || "");
    const replace = String(args.replace ?? args.to ?? "");
    if (!n || !find) return fail("patch_chapter_text", "chapterNumber and find required");
    const path = chapterPath(n);
    if (!(await env.files.exists(path))) return fail("patch_chapter_text", `Missing ${path}`);
    const prev = await env.files.readText(path);
    if (!prev.includes(find)) return fail("patch_chapter_text", "find string not in chapter");
    const next = prev.replace(find, replace);
    const snap = `${LONGFORM.runtimeDir}/chapter-${String(n).padStart(2, "0")}.prev.md`;
    const commit = await commitAtomicFileSet(env.files, [
        { path: snap, content: prev },
        { path, content: next },
    ]);
    if (!commit.ok) return fail("patch_chapter_text", commit.error || "commit failed");
    return okSynced(env, "patch_chapter_text", commit.written, {
        observations: ["Local patch only; run resync_chapter_state if facts changed."],
    });
};

export const replaceChapterText: ActionHandler = async (env, args) => {
    const n = Number(args.chapterNumber);
    const content = String(args.content || args.text || "").trim();
    if (!n || !content) return fail("replace_chapter_text", "chapterNumber and content required");
    const path = chapterPath(n);
    const prev = (await env.files.exists(path)) ? await env.files.readText(path) : "";
    const snap = `${LONGFORM.runtimeDir}/chapter-${String(n).padStart(2, "0")}.prev.md`;
    const mutations = [{ path, content: content.endsWith("\n") ? content : `${content}\n` }];
    if (prev) mutations.push({ path: snap, content: prev });
    const commit = await commitAtomicFileSet(env.files, mutations);
    if (!commit.ok) return fail("replace_chapter_text", commit.error || "commit failed");
    return okSynced(env, "replace_chapter_text", commit.written);
};

export const deleteLatestChapter: ActionHandler = async (env) => {
    const n = (await nextChapterNumber(env)) - 1;
    if (n < 1) return fail("delete_latest_chapter", "no chapter to delete");
    const path = chapterPath(n);
    if (!(await env.files.exists(path))) return fail("delete_latest_chapter", `Missing ${path}`);
    const prev = await env.files.readText(path);
    const trash = `${LONGFORM.runtimeDir}/deleted-chapter-${String(n).padStart(2, "0")}.md`;
    await env.files.writeText(trash, prev);
    await env.files.writeText(path, "");
    return ok("delete_latest_chapter", [path, trash], {
        observations: ["Latest chapter body cleared; snapshot kept under runtime. Resync state if needed."],
        meta: { chapterNumber: n },
    });
};

export const renameEntity: ActionHandler = async (env, args) => {
    const from = String(args.from || args.find || "").trim();
    const to = String(args.to || args.replace || "").trim();
    if (!from || !to) return fail("rename_entity", "from and to required");
    const listing = await env.files.list("chapters").catch(() => ({ files: [] as string[] }));
    const paths = [
        LONGFORM.outline,
        LONGFORM.currentState,
        LONGFORM.hooks,
        LONGFORM.summaries,
        LONGFORM.worldView,
        ...listing.files.map((f) => (f.startsWith("chapters/") ? f : `chapters/${f}`)),
    ];
    const mutations: Array<{ path: string; content: string }> = [];
    for (const path of paths) {
        if (!(await env.files.exists(path))) continue;
        const prev = await env.files.readText(path);
        if (!prev.includes(from)) continue;
        mutations.push({ path, content: prev.split(from).join(to) });
    }
    if (!mutations.length) return fail("rename_entity", "name not found");
    const commit = await commitAtomicFileSet(env.files, mutations);
    if (!commit.ok) return fail("rename_entity", commit.error || "commit failed");
    return ok("rename_entity", commit.written, { meta: { from, to, files: mutations.length } });
};

export const importChapters: ActionHandler = async (env, args) => {
    let source = String(args.sourceText || "");
    const sourcePath = String(args.sourcePath || args.from || "");
    if (!source && sourcePath && (await env.files.exists(sourcePath))) source = await env.files.readText(sourcePath);
    if (!source.trim()) return fail("import_chapters", "sourcePath or sourceText required");
    await ensureNovelContinuityLedger(env.files, String(args.title || "导入连载"));
    const resume = Number(args.resumeFrom) || 0;
    const chunks = splitImportedChapters(source).filter((c) => c.number >= resume);
    if (!chunks.length) return fail("import_chapters", "no chapters detected");
    const mutations = chunks.map((c) => ({
        path: chapterPath(c.number),
        content: c.body.startsWith("#") ? `${c.body.trim()}\n` : `# ${c.title}\n\n${c.body.trim()}\n`,
    }));
    const summaries = chunks.map((c) => `- 第${c.number}章 ${c.title}：（导入，待重结算）`).join("\n");
    mutations.push({
        path: LONGFORM.summaries,
        content: `${(await readOptional(env, LONGFORM.summaries)).trim()}\n${summaries}\n`.replace(/^\n+/, ""),
    });
    const commit = await commitAtomicFileSet(env.files, mutations);
    if (!commit.ok) return fail("import_chapters", commit.error || "commit failed");
    return ok("import_chapters", commit.written, {
        observations: ["Imported manuscript split into chapters. Run resync_chapter_state on the latest chapter before writing next."],
        meta: { count: chunks.length, first: chunks[0].number, last: chunks[chunks.length - 1].number },
    });
};

export const importCanon: ActionHandler = async (env, args) => {
    let source = String(args.sourceText || "");
    const sourcePath = String(args.sourcePath || args.from || "");
    if (!source && sourcePath && (await env.files.exists(sourcePath))) source = await env.files.readText(sourcePath);
    if (!source.trim()) return fail("import_canon", "source required");
    const crew = createCrewRun();
    const parsed = await runCrewJson<{ canonMd?: string; boundaryMd?: string }>(
        env,
        crew,
        "importer",
        `提取正典边界（可写/不可写）。输出 JSON：{canonMd, boundaryMd}。\n\n${source.slice(0, 14000)}`,
    );
    const mutations = [
        { path: ".minimalist/canon/source.md", content: source.slice(0, 80000) },
        { path: ".minimalist/canon/facts.md", content: parsed?.canonMd || "# 正典\n" },
        { path: ".minimalist/canon/boundary.md", content: parsed?.boundaryMd || "# 信息边界\n" },
    ];
    const commit = await commitAtomicFileSet(env.files, mutations);
    if (!commit.ok) return fail("import_canon", commit.error || "commit failed");
    return ok("import_canon", commit.written, { meta: { crew: crew.trace } });
};

export const refreshFanficCanon: ActionHandler = async (env, args) => {
    const canon = await readOptional(env, ".minimalist/canon/facts.md");
    if (!canon.trim()) return fail("refresh_fanfic_canon", "no canon — run import_canon first");
    const crew = createCrewRun();
    const parsed = await runCrewJson<{ factsMd?: string; conflicts?: string[] }>(
        env,
        crew,
        "auditor",
        `对照正典与当前大纲，刷新可写边界。输出 JSON：{factsMd, conflicts:string[]}\n\n正典：\n${canon.slice(0, 6000)}\n\n大纲：\n${(await readOptional(env, LONGFORM.outline)).slice(0, 4000)}\n指令：${String(args.instruction || "")}`,
    );
    const path = ".minimalist/canon/facts.md";
    await env.files.writeText(path, parsed?.factsMd || canon);
    return ok("refresh_fanfic_canon", [path], {
        meta: { crew: crew.trace, conflicts: parsed?.conflicts || [] },
        observations: parsed?.conflicts,
    });
};

async function writeMaterialJsonIndex(env: Parameters<ActionHandler>[0]) {
    const { listMaterialDocuments } = await import("../retrieval/fts-store");
    const docs = await listMaterialDocuments(env.files);
    const indexPath = `${LONGFORM.materialsDir}/_index.json`;
    await env.files.writeText(
        indexPath,
        JSON.stringify({ updatedAt: new Date().toISOString(), engine: "fts5+bm25", docs: buildMaterialIndexMeta(docs) }, null, 2),
    );
    return indexPath;
}

export const ingestMaterial: ActionHandler = async (env, args) => {
    const title = String(args.title || "material").replace(/[^\w\u4e00-\u9fff.-]+/g, "_");
    let body = String(args.sourceText || args.content || "");
    const sourcePath = String(args.sourcePath || "");
    if (!body && sourcePath && (await env.files.exists(sourcePath))) body = await env.files.readText(sourcePath);
    if (!body.trim()) return fail("ingest_material", "content required");
    const purpose = String(args.purpose || "reference");
    const path = `${LONGFORM.materialsDir}/${title}.md`;
    await env.files.writeText(path, `---\npurpose: ${purpose}\n---\n\n${body}\n`);
    const indexPath = await writeMaterialJsonIndex(env);
    const { rebuildMaterialsFts } = await import("../retrieval/fts-store");
    const fts = await rebuildMaterialsFts(env.files);
    return ok("ingest_material", [path, indexPath, ...fts.paths], {
        capabilityId: "workspace",
        observations: [`Material FTS5 index rebuilt (${fts.count} docs).`],
        meta: { ftsCount: fts.count },
    });
};

export const retrieveMaterial: ActionHandler = async (env, args) => {
    const query = String(args.query || args.q || "").trim();
    if (!query) return fail("retrieve_material", "query required");
    const indexPath = await writeMaterialJsonIndex(env);
    const { searchMaterialsFts } = await import("../retrieval/fts-store");
    const { hits, engine } = await searchMaterialsFts(env.files, query, 8);
    const path = ".minimalist/materials/_last-retrieval.md";
    await env.files.writeText(
        path,
        [
            `# 检索：${query}`,
            "",
            `engine: ${engine}`,
            `hits: ${hits.length}`,
            "",
            ...hits.flatMap((h) => [`## ${h.path} （${h.score.toFixed(3)}${h.purpose ? ` · ${h.purpose}` : ""}）`, h.excerpt, ""]),
        ].join("\n"),
    );
    return ok("retrieve_material", [path, indexPath], { capabilityId: "workspace", meta: { hits, engine } });
};

export const listWorks: ActionHandler = async (env) => {
    const listing = await env.files.list("works").catch(() => ({ files: [] as string[], directories: [] as string[] }));
    const path = ".minimalist/harness/works-index.md";
    await env.files.writeText(
        path,
        ["# 作品索引", "", ...listing.directories.map((d) => `- ${d}`), ...listing.files.map((f) => `- ${f}`), ""].join("\n"),
    );
    return ok("list_works", [path], { capabilityId: "workspace", meta: { directories: listing.directories } });
};

export const inspectWork: ActionHandler = async (env, args) => {
    const root = String(args.workId || args.id || "").replace(/^works\//, "");
    if (!root) return fail("inspect_work", "workId required");
    const base = `works/${root}`;
    const manifest = `${base}/work.json`;
    if (!(await env.files.exists(manifest))) return fail("inspect_work", "work.json missing");
    const listing = await env.files.list(`${base}/source`).catch(() => ({ files: [] as string[] }));
    const path = `${base}/inspect.md`;
    await env.files.writeText(
        path,
        [`# ${root}`, "", await env.files.readText(manifest), "", "## source", ...listing.files.map((f) => `- ${f}`), ""].join("\n"),
    );
    return ok("inspect_work", [path], { capabilityId: "workspace", workId: base });
};

export const grepWorkspace: ActionHandler = async (env, args) => {
    const q = String(args.query || args.q || "").trim();
    if (!q) return fail("grep_workspace", "query required");
    const roots = ["chapters", ".minimalist", "works"];
    const hits: string[] = [];
    for (const root of roots) {
        const listing = await env.files.list(root).catch(() => ({ files: [] as string[] }));
        for (const file of listing.files.slice(0, 80)) {
            const path = file.includes("/") ? file : `${root}/${file}`;
            try {
                const text = await env.files.readText(path);
                if (text.includes(q)) hits.push(`${path}:${text.split("\n").findIndex((l) => l.includes(q)) + 1}`);
            } catch {
                // skip binary
            }
        }
    }
    const path = ".minimalist/harness/grep.md";
    await env.files.writeText(path, [`# grep ${q}`, "", ...hits.map((h) => `- ${h}`), ""].join("\n"));
    return ok("grep_workspace", [path], { capabilityId: "workspace", meta: { hits } });
};

export const getForecast: ActionHandler = async (env) => {
    const latest = ".minimalist/forecast/latest.md";
    if (!(await env.files.exists(latest))) return fail("get_forecast", "no forecast");
    return ok("get_forecast", [latest], { observations: [(await env.files.readText(latest)).slice(0, 2000)] });
};

export const playRevise: ActionHandler = async (env, args) => {
    const root = await resolveWorkRoot(env.files, args, { profileId: "interactive-world", prefix: "play-" });
    if (!root) return fail("play_revise", "还没有 Play 世界。请先点「开始 Play」。");
    const statePath = `${root}/source/world-state.json`;
    if (!(await env.files.exists(statePath))) return fail("play_revise", "missing world-state");
    const instruction = String(args.instruction || "修订世界契约与当前场景，不重置玩家进度。");
    const prev = normalizePlayWorld(JSON.parse(await env.files.readText(statePath)));
    const crew = createCrewRun();
    const parsed = await runCrewJson<{ worldState?: unknown; contractMd?: string; narration?: string; options?: string[] }>(
        env,
        crew,
        "play-architect",
        `${instruction}\n\n契约：\n${await readOptional(env, `${root}/source/world-contract.md`)}\n\n状态：\n${JSON.stringify(prev)}`,
    );
    if (!parsed) return fail("play_revise", "Invalid play JSON");
    const next = normalizePlayWorld(parsed.worldState ?? prev);
    next.turn = prev.turn;
    next.history = prev.history;
    const narration = parsed.narration || "";
    const options = parsed.options || [];
    const mutations = [
        { path: playSnapshotPath(root, prev.turn), content: JSON.stringify({ world: prev, tag: "pre-revise" }, null, 2) },
        { path: statePath, content: JSON.stringify(next, null, 2) },
        { path: `${root}/source/hud.md`, content: renderHud(next, narration || "（修订后）", options) },
    ];
    if (parsed.contractMd) mutations.push({ path: `${root}/source/world-contract.md`, content: parsed.contractMd });
    if (parsed.narration) {
        mutations.push({
            path: `${root}/source/last-step.json`,
            content: JSON.stringify({ narration, options, turn: next.turn }, null, 2),
        });
    }
    const commit = await commitAtomicFileSet(env.files, mutations);
    if (!commit.ok) return fail("play_revise", commit.error || "commit failed");
    return ok("play_revise", commit.written, { capabilityId: "interactive-world", workId: root, meta: { crew: crew.trace } });
};

export const playEdit: ActionHandler = async (env, args) => {
    const root = await resolveWorkRoot(env.files, args, { profileId: "interactive-world", prefix: "play-" });
    const patch = args.worldState;
    if (!root) return fail("play_edit", "还没有 Play 世界。请先点「开始 Play」。");
    if (patch == null) return fail("play_edit", "worldState required");
    const statePath = `${root}/source/world-state.json`;
    const prev = JSON.parse((await env.files.exists(statePath)) ? await env.files.readText(statePath) : "{}") as Record<string, unknown>;
    const next = { ...prev, ...(typeof patch === "object" && patch ? (patch as Record<string, unknown>) : {}) };
    await env.files.writeText(statePath, JSON.stringify(next, null, 2));
    return ok("play_edit", [statePath], { capabilityId: "interactive-world", workId: root });
};

export const inspectPlay: ActionHandler = async (env, args) => {
    const root = await resolveWorkRoot(env.files, args, { profileId: "interactive-world", prefix: "play-" });
    if (!root) return fail("inspect_play", "还没有 Play 世界。请先点「开始 Play」。");
    const statePath = `${root}/source/world-state.json`;
    if (!(await env.files.exists(statePath))) return fail("inspect_play", "missing world-state");
    const hud = `${root}/source/hud.md`;
    const last = await readOptional(env, `${root}/source/last-step.json`);
    await env.files.writeText(hud, `# HUD\n\n\`\`\`json\n${await env.files.readText(statePath)}\n\`\`\`\n\n## 最近一步\n\n${last}\n`);
    return ok("inspect_play", [hud, statePath], { capabilityId: "interactive-world", workId: root });
};

export const inspectStoryGraph: ActionHandler = async (env, args) => {
    const root = await resolveWorkRoot(env.files, args, { profileId: "interactive-film", prefix: "film-" });
    if (!root) return fail("inspect_story_graph", "还没有互动影游。请先生成剧情树。");
    const graphPath = `${root}/source/story-graph.json`;
    if (!(await env.files.exists(graphPath))) return fail("inspect_story_graph", "missing graph");
    const graph = JSON.parse(await env.files.readText(graphPath)) as { nodes?: unknown[]; edges?: unknown[] };
    const path = `${root}/source/graph-inspect.md`;
    await env.files.writeText(
        path,
        `# 剧情树\n\n- 节点 ${graph.nodes?.length || 0}\n- 边 ${graph.edges?.length || 0}\n\n\`\`\`json\n${JSON.stringify(graph, null, 2).slice(0, 8000)}\n\`\`\`\n`,
    );
    return ok("inspect_story_graph", [path], { capabilityId: "interactive-film", workId: root });
};

export const translationRevise: ActionHandler = async (env, args) => {
    const root = await resolveWorkRoot(env.files, args, { profileId: "translation", prefix: "tr-" });
    if (!root) return fail("translation_revise", "还没有译文工程。请先做长文翻译。");
    const path = `${root}/source/translation.md`;
    if (!(await env.files.exists(path))) return fail("translation_revise", "missing translation");
    const crew = createCrewRun();
    const next = await runCrewWorker(
        env,
        crew,
        "translator",
        `按指令修订译文，保持术语。只输出译文 Markdown。\n指令：${String(args.instruction || "")}\n\n${(await env.files.readText(path)).slice(0, 16000)}`,
    );
    await env.files.writeText(`${root}/source/translation.prev.md`, await env.files.readText(path));
    await env.files.writeText(path, next.trim());
    return ok("translation_revise", [path], { capabilityId: "translation", workId: root, meta: { crew: crew.trace } });
};

export const translationExport: ActionHandler = async (env, args) => {
    const root = await resolveWorkRoot(env.files, args, { profileId: "translation", prefix: "tr-" });
    if (!root) return fail("translation_export", "还没有译文工程。请先做长文翻译。");
    const src = `${root}/source/translation.md`;
    if (!(await env.files.exists(src))) return fail("translation_export", "missing translation");
    const body = await env.files.readText(src);
    const glossary = await readOptional(env, `${root}/source/glossary.json`);
    const format = String(args.format || "md");
    const outMd = `${root}/export/translation.md`;
    const outGlossary = `${root}/export/glossary.json`;
    const written = [outMd, outGlossary];
    await env.files.writeText(outMd, body);
    await env.files.writeText(outGlossary, glossary || "{}");
    if (format === "html" || format === "epub") {
        const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Translation</title></head><body>${body
            .split(/\n\n+/)
            .map((p) => `<p>${p.replace(/</g, "&lt;").replace(/\n/g, "<br>")}</p>`)
            .join("\n")}</body></html>`;
        const outHtml = `${root}/export/translation.html`;
        await env.files.writeText(outHtml, html);
        written.push(outHtml);
    }
    return ok("translation_export", written, { capabilityId: "translation", workId: root, meta: { format } });
};

export const scriptRevise: ActionHandler = async (env, args) => {
    const root = await resolveWorkRoot(env.files, args, { profileId: "script", prefix: "script-" });
    if (!root) return fail("script_revise", "还没有剧本。请先点「生成剧本」。");
    const path = `${root}/source/script.md`;
    if (!(await env.files.exists(path))) return fail("script_revise", "missing script");
    const prev = await env.files.readText(path);
    const crew = createCrewRun();
    const next = await runCrewWorker(env, crew, "script-writer", `${String(args.instruction || "修订剧本")}\n\n${prev}`);
    const commit = await commitAtomicFileSet(env.files, [
        { path: `${root}/source/script.prev.md`, content: prev },
        { path, content: next.trim() },
    ]);
    if (!commit.ok) return fail("script_revise", commit.error || "commit failed");
    return ok("script_revise", commit.written, { capabilityId: "script", workId: root, meta: { crew: crew.trace } });
};

export const storyboardRevise: ActionHandler = async (env, args) => {
    const root = await resolveWorkRoot(env.files, args, { profileId: "storyboard", prefix: "board-" });
    if (!root) return fail("storyboard_revise", "还没有分镜。请先点「生成分镜」。");
    const path = `${root}/source/storyboard.md`;
    if (!(await env.files.exists(path))) return fail("storyboard_revise", "missing storyboard");
    const prev = await env.files.readText(path);
    const crew = createCrewRun();
    const parsed = await runCrewJson<{ storyboardMd?: string; prompts?: Array<{ id: string; prompt: string }> }>(
        env,
        crew,
        "storyboard-artist",
        `${String(args.instruction || "修订分镜")}\n\n${prev}`,
    );
    if (!parsed?.storyboardMd) return fail("storyboard_revise", "Invalid storyboard JSON");
    const mutations = [
        { path: `${root}/source/storyboard.prev.md`, content: prev },
        { path, content: parsed.storyboardMd },
    ];
    for (const p of parsed.prompts || []) {
        mutations.push({ path: `${root}/source/image-prompts/${p.id || "shot"}.md`, content: p.prompt || "" });
    }
    const commit = await commitAtomicFileSet(env.files, mutations);
    if (!commit.ok) return fail("storyboard_revise", commit.error || "commit failed");
    return ok("storyboard_revise", commit.written, { capabilityId: "storyboard", workId: root, meta: { crew: crew.trace } });
};

export const coverRevise: ActionHandler = async (env, args) => {
    const root = await resolveWorkRoot(env.files, args, { profileId: "visual-asset", prefix: "cover-" });
    if (!root) return fail("cover_revise", "还没有封面提示。请先点「封面绘词」。");
    const path = `${root}/source/cover-prompt.md`;
    if (!(await env.files.exists(path))) return fail("cover_revise", "missing cover prompt");
    const crew = createCrewRun();
    const next = (
        await runCrewWorker(env, crew, "cover-artist", `${String(args.instruction || "把人物拉近、标题更大")}\n\n旧提示：\n${await env.files.readText(path)}`)
    ).trim();
    const written = [path];
    await env.files.writeText(path, next);
    const observations = ["Cover prompt revised."];
    if (args.skipImage !== true && env.generateImage) {
        const image = await env.generateImage(next, env.signal);
        if (image?.dataUrl) {
            written.push(...(await persistCoverImage(env.files, `${root}/source/cover.png`, image.dataUrl)));
            observations.push("Cover image regenerated.");
        }
    }
    return ok("cover_revise", written, { capabilityId: "visual", workId: root, meta: { crew: crew.trace }, observations });
};

export const configureNotify: ActionHandler = async (env, args) => {
    const url = String(args.webhookUrl || args.url || "").trim();
    if (!url.startsWith("http")) return fail("configure_notify", "webhookUrl required");
    const channelRaw = String(args.channel || "").toLowerCase();
    const channel =
        channelRaw === "feishu" || channelRaw === "wecom" || channelRaw === "webhook"
            ? channelRaw
            : /feishu\.cn|larksuite\.com/i.test(url)
              ? "feishu"
              : /qyapi\.weixin\.qq\.com/i.test(url)
                ? "wecom"
                : "webhook";
    const path = ".minimalist/harness/notify.json";
    await env.files.writeText(
        path,
        JSON.stringify(
            {
                channel,
                webhookUrl: url,
                events: args.events || ["chapter-complete", "pipeline-error", "critical-pause", "schedule-done"],
                secret: String(args.secret || ""),
                signSecret: String(args.signSecret || ""),
            },
            null,
            2,
        ),
    );
    return ok("configure_notify", [path], {
        capabilityId: "workspace",
        observations: [`Notify channel=${channel} stored. Real POST fires on overnight events.`],
    });
};

export const rewriteChapter: ActionHandler = async (env, args) => {
    const n = Number(args.chapterNumber);
    if (!n) return fail("rewrite_chapter", "chapterNumber required");
    const path = chapterPath(n);
    if (!(await env.files.exists(path))) return fail("rewrite_chapter", `Missing ${path}`);
    const result = await reviseChapter(env, { ...args, mode: "rework", chapterNumber: n, stage: true });
    return { ...result, actionId: "rewrite_chapter" };
};

export const commitRewriteWorkspace: ActionHandler = async (env, args) => {
    const n = Number(args.chapterNumber);
    if (!n) return fail("commit_rewrite_workspace", "chapterNumber required");
    const { commitRewriteWorkspace: commitWs, readRewriteWorkspace } = await import("../rewrite-workspace");
    const staged = await readRewriteWorkspace(env.files, n);
    if (!staged) return fail("commit_rewrite_workspace", `no staged rewrite for chapter ${n}`);
    const result = await commitWs(env.files, n);
    if (!result.ok) return fail("commit_rewrite_workspace", result.error);

    const written = [...result.written];
    const observations = [`Committed staged rewrite for chapter ${n} into canon.`];
    const mode = staged.meta.mode;
    const shouldResettle = mode === "rewrite" || mode === "rework";
    if (shouldResettle) {
        try {
            const crew = createCrewRun();
            const currentState = await readOptional(env, LONGFORM.currentState);
            const hooks = await readOptional(env, LONGFORM.hooks);
            const settle = await runCrewJson<{
                currentStateMd?: string;
                hooksMd?: string;
                summaryLine?: string;
                observations?: string[];
            }>(
                env,
                crew,
                "settler",
                [
                    `章号：${n}`,
                    "—— 旧状态 ——",
                    currentState,
                    "—— 旧伏笔 ——",
                    hooks,
                    "—— 新正文 ——",
                    staged.after.slice(0, 12000),
                ].join("\n\n"),
            );
            const mutations: Array<{ path: string; content: string }> = [];
            if (settle?.currentStateMd) mutations.push({ path: LONGFORM.currentState, content: settle.currentStateMd });
            if (settle?.hooksMd) mutations.push({ path: LONGFORM.hooks, content: settle.hooksMd });
            if (settle?.summaryLine) {
                const prev = await readOptional(env, LONGFORM.summaries);
                mutations.push({
                    path: LONGFORM.summaries,
                    content: `${prev.trim()}\n${settle.summaryLine}\n`.replace(/^\n+/, ""),
                });
            }
            if (mutations.length) {
                const settled = await commitAtomicFileSet(env.files, mutations);
                if (settled.ok) written.push(...settled.written);
                else observations.push("prose committed; settle ledger failed — run resync_chapter_state");
            }
            if (Array.isArray(settle?.observations)) observations.push(...settle.observations);
        } catch {
            observations.push("prose committed; settle-after-commit failed — run resync_chapter_state");
        }
    }

    return okSynced(env, "commit_rewrite_workspace", written, {
        observations,
        meta: { chapterNumber: n, mode, resettled: shouldResettle },
    });
};

export const discardRewriteWorkspace: ActionHandler = async (env, args) => {
    const n = Number(args.chapterNumber);
    if (!n) return fail("discard_rewrite_workspace", "chapterNumber required");
    const { discardRewriteWorkspace: discardWs } = await import("../rewrite-workspace");
    const result = await discardWs(env.files, n);
    if (!result.ok) return fail("discard_rewrite_workspace", result.error);
    return ok("discard_rewrite_workspace", result.written, {
        observations: [`Discarded staged rewrite for chapter ${n}.`],
        meta: { chapterNumber: n },
    });
};

export const previewRewriteWorkspace: ActionHandler = async (env, args) => {
    const n = Number(args.chapterNumber);
    if (!n) return fail("preview_rewrite_workspace", "chapterNumber required");
    const { readRewriteWorkspace } = await import("../rewrite-workspace");
    const staged = await readRewriteWorkspace(env.files, n);
    if (!staged) return fail("preview_rewrite_workspace", `no staged rewrite for chapter ${n}`);
    return ok("preview_rewrite_workspace", [staged.meta.workspacePath, staged.meta.prevPath], {
        observations: [staged.diff.slice(0, 4000)],
        meta: {
            chapterNumber: n,
            before: staged.before.slice(0, 12000),
            after: staged.after.slice(0, 12000),
            diff: staged.diff.slice(0, 12000),
            workspace: staged.meta,
        },
    });
};

export const configureResearchApi: ActionHandler = async (env, args) => {
    const baseUrl = String(args.baseUrl || args.url || "").trim();
    const apiKey = String(args.apiKey || args.key || "").trim();
    const enabled = args.enabled !== false && Boolean(baseUrl && apiKey);
    const path = ".minimalist/harness/research-api.json";
    await env.files.writeText(
        path,
        JSON.stringify(
            {
                enabled,
                baseUrl,
                apiKey,
                path: String(args.path || "/v1/genre-intel"),
            },
            null,
            2,
        ),
    );
    return ok("configure_research_api", [path], {
        capabilityId: "workspace",
        observations: [
            enabled
                ? "External genre research API configured. market_research will try it first."
                : "Research API disabled or incomplete — market_research stays crew-only.",
        ],
    });
};
