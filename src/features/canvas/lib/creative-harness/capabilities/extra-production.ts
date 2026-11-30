import { artifactRevisionFromPaths, commitAtomicFileSet, type FileMutation } from "../atomic-commit";
import type { ActionHandler, ActionResult } from "../contracts";
import { createCrewRun, runCrewJson, runCrewWorker, runCrewWorkersParallel } from "../crew/run-worker";
import { isCrewRoleId } from "../crew/roles";
import { resolveWorkRoot } from "../resolve-work";
import { ensureNovelContinuityLedger } from "../ledger-ensure";
import { LONGFORM } from "../paths";

function fail(actionId: ActionResult["actionId"], error: string): ActionResult {
    return { ok: false, capabilityId: "longform", actionId, persistedPaths: [], error };
}

function ok(actionId: ActionResult["actionId"], paths: string[], extra?: Partial<ActionResult>): ActionResult {
    return {
        ok: true,
        capabilityId: extra?.capabilityId || "longform",
        actionId,
        persistedPaths: paths,
        artifactRevision: artifactRevisionFromPaths(paths),
        ...extra,
    };
}

async function readOptional(env: Parameters<ActionHandler>[0], path: string) {
    if (!(await env.files.exists(path))) return "";
    return env.files.readText(path);
}

export const reviseFoundation: ActionHandler = async (env, args) => {
    const title = String(args.title || "Untitled");
    const instruction = String(args.instruction || args.brief || "").trim();
    if (!instruction) return fail("revise_foundation", "instruction required");
    await ensureNovelContinuityLedger(env.files, title);
    const crew = createCrewRun();
    const { listVolumeDocuments } = await import("../volumes");
    const volumes = await listVolumeDocuments(env.files);
    const current = {
        outline: await readOptional(env, LONGFORM.outline),
        rules: await readOptional(env, LONGFORM.writingRules),
        world: await readOptional(env, LONGFORM.worldView),
        volumesText: volumes.map((v) => `### ${v.path}\n${v.body}`).join("\n\n") || await readOptional(env, `${LONGFORM.volumesDir}/volume-01.md`),
    };
    const parsed = await runCrewJson<{
        outlineMd?: string;
        writingRulesMd?: string;
        worldViewMd?: string;
        volume01Md?: string;
        volumes?: Array<{ index?: number; title?: string; bodyMd?: string; chapterStart?: number; chapterEnd?: number }>;
    }>(
        env,
        crew,
        "architect",
        [
            "修订地基，保留用户未要求改动的事实。输出 JSON：outlineMd, writingRulesMd, worldViewMd, volumes[{index,title,bodyMd,chapterStart,chapterEnd}], volume01Md(兼容)。",
            `指令：${instruction}`,
            "—— 现大纲 ——",
            current.outline.slice(0, 5000),
            "—— 现规则 ——",
            current.rules.slice(0, 3000),
            "—— 现世界观 ——",
            current.world.slice(0, 3000),
            "—— 现全部分卷 ——",
            current.volumesText.slice(0, 8000),
        ].join("\n\n"),
    );
    if (!parsed) return fail("revise_foundation", "Invalid architect JSON");
    const mutations: FileMutation[] = [
        { path: LONGFORM.outline, content: parsed.outlineMd || current.outline },
        { path: LONGFORM.writingRules, content: parsed.writingRulesMd || current.rules },
        { path: LONGFORM.worldView, content: parsed.worldViewMd || current.world },
    ];
    if (parsed.volumes?.length) {
        for (const vol of parsed.volumes) {
            const index = Math.max(1, Number(vol.index) || 1);
            const path = `${LONGFORM.volumesDir}/volume-${String(index).padStart(2, "0")}.md`;
            const range =
                vol.chapterStart != null && vol.chapterEnd != null
                    ? `\n\n> 章范围：${vol.chapterStart}-${vol.chapterEnd}\n`
                    : "";
            mutations.push({ path, content: vol.bodyMd?.trim() || `# ${vol.title || `第${index}卷`}${range}\n` });
        }
    } else {
        mutations.push({
            path: `${LONGFORM.volumesDir}/volume-01.md`,
            content: parsed.volume01Md || volumes[0]?.body || "# 第1卷\n",
        });
    }
    const commit = await commitAtomicFileSet(env.files, mutations);
    if (!commit.ok) return fail("revise_foundation", commit.error || "commit failed");
    return ok("revise_foundation", commit.written, { meta: { crew: crew.trace, volumeCount: parsed.volumes?.length || 1 } });
};

export const importStory: ActionHandler = async (env, args) => {
    const sourcePath = String(args.sourcePath || args.from || "");
    let source = String(args.sourceText || "");
    if (!source && sourcePath && (await env.files.exists(sourcePath))) source = await env.files.readText(sourcePath);
    if (!source.trim()) return fail("import_story", "sourcePath or sourceText required");
    const title = String(args.title || "导入作品");
    await ensureNovelContinuityLedger(env.files, title);
    const crew = createCrewRun();
    const parsed = await runCrewJson<{
        outlineMd?: string;
        currentStateMd?: string;
        hooksMd?: string;
        chapterSummariesMd?: string;
        characters?: Array<{ filename: string; body: string }>;
    }>(env, crew, "importer", `书名：${title}\n\n母本：\n${source.slice(0, 16000)}`);
    if (!parsed) return fail("import_story", "Invalid importer JSON");
    const mutations = [
        { path: LONGFORM.outline, content: parsed.outlineMd || "" },
        { path: LONGFORM.currentState, content: parsed.currentStateMd || "" },
        { path: LONGFORM.hooks, content: parsed.hooksMd || "" },
        { path: LONGFORM.summaries, content: parsed.chapterSummariesMd || "" },
        {
            path: `${LONGFORM.charactersDir}/imported.md`,
            content: (parsed.characters || []).map((c) => c.body).join("\n\n---\n\n"),
        },
    ];
    for (const card of parsed.characters || []) {
        const name = (card.filename || "role.md").replace(/[^\w\u4e00-\u9fff.-]+/g, "_");
        mutations.push({
            path: `${LONGFORM.charactersDir}/${name.endsWith(".md") ? name : `${name}.md`}`,
            content: card.body,
        });
    }
    const commit = await commitAtomicFileSet(env.files, mutations);
    if (!commit.ok) return fail("import_story", commit.error || "commit failed");
    return ok("import_story", commit.written, { meta: { crew: crew.trace, sourcePath } });
};

export const marketResearch: ActionHandler = async (env, args) => {
    const crew = createCrewRun();
    const outline = await readOptional(env, LONGFORM.outline);
    const query = String(args.instruction || args.brief || outline.slice(0, 200) || "网文题材");
    const brief = `题材/指令：${query}\n\n大纲：\n${outline.slice(0, 6000)}`;

    let externalBlock = "";
    const observations: string[] = [];
    try {
        const { fetchExternalGenreIntel } = await import("../research-api");
        const ext = await fetchExternalGenreIntel(env.files, query);
        if (ext?.hits?.length) {
            externalBlock = [
                "—— 外部题材 API ——",
                `来源：${ext.source}`,
                ...ext.hits.map((h) => `- ${h.title}${h.summary ? `：${h.summary}` : ""}${(h.tags || []).length ? ` 〔${h.tags!.join(", ")}〕` : ""}`),
            ].join("\n");
            observations.push(`External genre API returned ${ext.hits.length} hit(s).`);
        } else {
            observations.push("External genre API skipped or empty (configure_research_api when you have keys).");
        }
    } catch {
        observations.push("External genre API unavailable; crew-only research.");
    }

    const [radarVote] = await runCrewWorkersParallel(env, crew, [{ role: "radar", user: brief }]);
    const parsed = await runCrewJson<{ reportMd?: string; comps?: string[]; risks?: string[]; opportunities?: string[] }>(
        env,
        crew,
        "researcher",
        `${brief}\n\n${externalBlock}\n\n雷达意见：\n${radarVote.text.slice(0, 4000)}`,
    );
    if (!parsed) return fail("market_research", "Invalid research JSON");
    const path = ".minimalist/research/market.md";
    const body = [
        parsed.reportMd || "# 调研",
        "",
        externalBlock ? `${externalBlock}\n` : "",
        "## 对标",
        ...(parsed.comps || []).map((c) => `- ${c}`),
        "",
        "## 风险",
        ...(parsed.risks || []).map((c) => `- ${c}`),
        "",
        "## 机会",
        ...(parsed.opportunities || []).map((c) => `- ${c}`),
        "",
    ].join("\n");
    await env.files.writeText(path, body);
    return ok("market_research", [path], { meta: { crew: crew.trace }, observations });
};

export const exportManuscript: ActionHandler = async (env, args) => {
    const listing = await env.files.list("chapters").catch(() => ({ files: [] as string[], directories: [] as string[] }));
    const chapters = listing.files
        .filter((f) => /chapter-\d+\.md$/i.test(f.split("/").pop() || ""))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (!chapters.length) return fail("export_manuscript", "No chapters to export");
    const chapterBodies: Array<{ path: string; title: string; body: string }> = [];
    for (const file of chapters) {
        const path = file.startsWith("chapters/") ? file : `chapters/${file}`;
        const body = await env.files.readText(path);
        const title = body.match(/^#\s+(.+)$/m)?.[1]?.trim() || path.split("/").pop() || path;
        chapterBodies.push({ path, title, body });
    }
    const parts = chapterBodies.map((c) => c.body);
    const crew = createCrewRun();
    const compiled = await runCrewWorker(
        env,
        crew,
        "auditor",
        `整理为带目录的完整书稿。保留各章原文，不要改写情节。\n\n${parts.join("\n\n---\n\n").slice(0, 24000)}`,
    );
    const md = compiled.trim() || parts.join("\n\n---\n\n");
    const format = String(args.format || "md").toLowerCase();
    let bookTitle = String(args.title || "");
    if (!bookTitle && (await env.files.exists(LONGFORM.projectJson))) {
        try {
            bookTitle = String((JSON.parse(await env.files.readText(LONGFORM.projectJson)) as { title?: string }).title || "");
        } catch {
            bookTitle = "";
        }
    }
    bookTitle = bookTitle || "Untitled";
    const written = ["export/book.md"];
    await env.files.writeText("export/book.md", md);
    if (format === "txt") {
        await env.files.writeText("export/book.txt", md.replace(/^#+\s*/gm, ""));
        written.push("export/book.txt");
    }
    if (format === "html" || format === "epub" || format === "all") {
        const html = `<!DOCTYPE html><html lang="zh"><head><meta charset="utf-8"><title>${bookTitle}</title></head><body>${md
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/^# (.*)$/gm, "<h1>$1</h1>")
            .replace(/^## (.*)$/gm, "<h2>$1</h2>")
            .replace(/\n\n/g, "</p><p>")}</body></html>`;
        await env.files.writeText("export/book.html", html);
        written.push("export/book.html");
    }
    if (format === "epub" || format === "all") {
        const { buildEpubPackage } = await import("../export/epub");
        const bytes = buildEpubPackage({
            title: bookTitle,
            author: String(args.author || "Minimalist Canvas"),
            language: String(args.lang || args.language || "zh"),
            chapters: chapterBodies.map((c, i) => ({
                id: `c${i + 1}`,
                title: c.title,
                bodyMarkdown: c.body,
            })),
        });
        if (!env.files.writeBytes) return fail("export_manuscript", "writeBytes unavailable for EPUB binary");
        await env.files.writeBytes("export/book.epub", bytes);
        written.push("export/book.epub");
        await env.files.writeText(
            "export/book.epub.meta.json",
            JSON.stringify({ bytes: bytes.byteLength, chapters: chapterBodies.length, title: bookTitle }, null, 2),
        );
        written.push("export/book.epub.meta.json");
    }
    return ok("export_manuscript", [...written, ...chapters], {
        meta: { crew: crew.trace, chapterCount: chapters.length, format },
        observations:
            format === "epub" || format === "all"
                ? ["Wrote real EPUB 3 package to export/book.epub (for Kindle / Apple Books / Calibre)."]
                : undefined,
    });
};

export const illustratePlay: ActionHandler = async (env, args) => {
    const root = await resolveWorkRoot(env.files, args, { profileId: "interactive-world", prefix: "play-" });
    if (!root) return fail("illustrate_play", "还没有 Play 世界。请先点「开始 Play」。");
    const statePath = `${root}/source/world-state.json`;
    if (!(await env.files.exists(statePath))) return fail("illustrate_play", "missing world-state");
    const crew = createCrewRun();
    const parsed = await runCrewJson<{ prompts?: Array<{ id?: string; prompt?: string; caption?: string }> }>(
        env,
        crew,
        "illustrator",
        `为当前 Play 场景生成 3-8 条生图提示。\n\n${await env.files.readText(statePath)}`,
    );
    const prompts = parsed?.prompts || [];
    const mutations = prompts.map((p, i) => ({
        path: `${root}/source/image-prompts/${p.id || `play-${i + 1}`}.md`,
        content: `${p.caption || ""}\n\n${p.prompt || ""}`.trim(),
    }));
    if (!mutations.length) return fail("illustrate_play", "No prompts produced");
    const commit = await commitAtomicFileSet(env.files, mutations);
    if (!commit.ok) return fail("illustrate_play", commit.error || "commit failed");
    return ok("illustrate_play", commit.written, {
        capabilityId: "interactive-world",
        workId: root,
        meta: { crew: crew.trace },
    });
};

export const spawnCrewConsult: ActionHandler = async (env, args) => {
    const task = String(args.task || args.instruction || "").trim();
    if (!task) return fail("spawn_crew_worker", "task required");
    const raw = Array.isArray(args.roles) ? args.roles : [args.role || "planner"];
    const roles = raw.map((item) => String(item || "").trim()).filter(isCrewRoleId);
    if (!roles.length) return fail("spawn_crew_worker", "unknown crew role");
    const crew = createCrewRun();
    const votes = roles.length === 1
        ? [{ role: roles[0], text: await runCrewWorker(env, crew, roles[0], task), error: undefined as string | undefined }]
        : await runCrewWorkersParallel(
            env,
            crew,
            roles.map((role) => ({ role, user: task })),
        );
    const stamp = Date.now().toString(36);
    const mutations = votes.map((vote) => ({
        path: `.minimalist/harness/consult/${vote.role}-${stamp}.md`,
        content: `# ${vote.role}\n\n${vote.text || vote.error || ""}\n`,
    }));
    const commit = await commitAtomicFileSet(env.files, mutations);
    if (!commit.ok) return fail("spawn_crew_worker", commit.error || "commit failed");
    return ok("spawn_crew_worker", commit.written, {
        capabilityId: "workspace",
        meta: { crew: crew.trace, parallel: roles.length > 1, consult: votes.map((v) => v.text.slice(0, 800)) },
        observations: ["Consult only: no manuscript mutation unless the worker output is later applied via a production action."],
    });
};
