import { throwIfAborted } from "../abort";
import { artifactRevisionFromPaths, commitAtomicFileSet } from "../atomic-commit";
import type { ActionHandler, ActionResult, HarnessEnvironment, ReviseMode } from "../contracts";
import { createCrewRun, runCrewJson, runCrewWorker } from "../crew/run-worker";
import { ensureNovelContinuityLedger, isLongformFoundationReady } from "../ledger-ensure";
import { applyHookOps, parseHooksMarkdown, type HookOps } from "../hook-ledger";
import { countGlyphs, lengthObservation } from "../length-metrics";
import { chapterPath, LONGFORM } from "../paths";
import { formatVolumesForPlanner, listVolumeDocuments, resolveVolumeForChapter } from "../volumes";

function fail(
    actionId: ActionResult["actionId"],
    error: string,
    extra?: Partial<ActionResult>,
): ActionResult {
    return {
        ok: false,
        capabilityId: "longform",
        actionId,
        persistedPaths: [],
        error,
        ...extra,
    };
}

function ok(
    actionId: ActionResult["actionId"],
    paths: string[],
    extra?: Partial<ActionResult>,
): ActionResult {
    return {
        ok: true,
        capabilityId: "longform",
        actionId,
        profileId: "longform-novel",
        persistedPaths: paths,
        artifactRevision: artifactRevisionFromPaths(paths),
        ...extra,
    };
}

async function readOptional(env: HarnessEnvironment, path: string): Promise<string> {
    if (!(await env.files.exists(path))) return "";
    return env.files.readText(path);
}

export async function nextChapterNumber(env: HarnessEnvironment): Promise<number> {
    const listing = await env.files.list(LONGFORM.chaptersDir).catch(() => ({ files: [] as string[], directories: [] as string[] }));
    let max = 0;
    for (const file of listing.files) {
        const name = file.split("/").pop() || "";
        const m = name.match(/^chapter-(\d+)\.md$/i);
        if (m) max = Math.max(max, Number(m[1]));
    }
    return max + 1;
}

export const createBook: ActionHandler = async (env, args) => {
    env.onStage?.("create_book", "ensure ledger");
    const title = String(args.title || args.projectName || "Untitled Novel");
    const { created } = await ensureNovelContinuityLedger(env.files, title);

    const genre = String(args.genre || "其他");
    const brief = String(args.brief || args.instruction || "").trim();

    env.onStage?.("create_book", "architect");
    const crew = createCrewRun();
    const parsed = await runCrewJson<{
        outlineMd?: string;
        worldViewMd?: string;
        writingRulesMd?: string;
        currentStateMd?: string;
        hooksMd?: string;
        volume01Md?: string;
        volumes?: Array<{ index?: number; title?: string; bodyMd?: string; chapterStart?: number; chapterEnd?: number }>;
        authorIntentMd?: string;
        currentFocusMd?: string;
        characterCards?: Array<{ filename: string; body: string }>;
    }>(
        env,
        crew,
        "architect",
        [
            "根据简报生成地基。输出 JSON 字段：outlineMd, worldViewMd, writingRulesMd, currentStateMd, hooksMd, volumes (array of {index,title,bodyMd,chapterStart,chapterEnd}，至少 1 卷，长篇建议 2-3 卷), volume01Md (兼容旧字段), authorIntentMd, currentFocusMd, characterCards (array of {filename, body})。",
            `书名：${title}`,
            `题材：${genre}`,
            `简报：\n${brief || "（用户未提供详细简报，请给出可扩展的通用开局设定）"}`,
        ].join("\n"),
    );
    if (!parsed) return fail("create_book", "Foundation model output was not valid JSON");

    const volumeSpecs =
        parsed.volumes?.length
            ? parsed.volumes
            : [{ index: 1, title: "第1卷", bodyMd: parsed.volume01Md || `# 第1卷\n`, chapterStart: 1, chapterEnd: 30 }];

    const mutations = [
        { path: LONGFORM.outline, content: parsed.outlineMd || `# ${title}\n\n## 总览\n` },
        { path: LONGFORM.worldView, content: parsed.worldViewMd || `# 世界观\n` },
        { path: LONGFORM.writingRules, content: parsed.writingRulesMd || `# 写作规则\n` },
        { path: LONGFORM.currentState, content: parsed.currentStateMd || `# 当前状态\n` },
        { path: LONGFORM.hooks, content: parsed.hooksMd || `# 伏笔池\n\n| id | 内容 | 埋设章 | 状态 |\n| --- | --- | --- | --- |\n` },
        { path: LONGFORM.authorIntent, content: parsed.authorIntentMd || `# 作者意图\n\n${brief || title}\n` },
        { path: LONGFORM.currentFocus, content: parsed.currentFocusMd || `# 当前焦点\n\n开篇压力与人物差异。\n` },
        {
            path: LONGFORM.projectJson,
            content: JSON.stringify(
                {
                    kind: "novel",
                    title,
                    genre,
                    status: "drafting",
                    volumes: volumeSpecs.length,
                    updatedAt: new Date().toISOString(),
                },
                null,
                2,
            ),
        },
        {
            path: LONGFORM.workManifest,
            content: JSON.stringify({ version: 1, profileId: "longform-novel", title, createdAt: new Date().toISOString() }, null, 2),
        },
    ];

    for (const vol of volumeSpecs) {
        const index = Math.max(1, Number(vol.index) || 1);
        const path = `${LONGFORM.volumesDir}/volume-${String(index).padStart(2, "0")}.md`;
        const range =
            vol.chapterStart != null && vol.chapterEnd != null
                ? `\n\n> 章范围：${vol.chapterStart}-${vol.chapterEnd}\n`
                : "";
        mutations.push({
            path,
            content: vol.bodyMd?.trim() || `# ${vol.title || `第${index}卷`}${range}\n`,
        });
    }

    for (const card of parsed.characterCards || []) {
        const name = card.filename.replace(/[^\w\u4e00-\u9fff.-]+/g, "_") || "character.md";
        const filename = name.endsWith(".md") ? name : `${name}.md`;
        if (filename.startsWith("_")) continue;
        mutations.push({ path: `${LONGFORM.charactersDir}/${filename}`, content: card.body });
    }

    const commit = await commitAtomicFileSet(env.files, mutations);
    if (!commit.ok) return fail("create_book", commit.error || "atomic commit failed");

    return ok("create_book", [...created, ...commit.written], {
        workId: "default",
        meta: { title, genre, crew: crew.trace },
    });
};

export const writeChapters: ActionHandler = async (env, args) => {
    const readiness = await isLongformFoundationReady(env.files);
    if (!readiness.ready) {
        return fail("write_chapters", `Foundation not ready. Missing: ${readiness.missing.join(", ")}`);
    }

    const count = Math.max(1, Math.min(Number(args.count) || 1, 5));
    const start = args.chapterNumber != null ? Number(args.chapterNumber) : await nextChapterNumber(env);
    const instruction = String(args.instruction || args.externalContext || "").trim();
    const allPaths: string[] = [];
    const observations: string[] = [];
    const crewTraces: unknown[] = [];

    for (let i = 0; i < count; i++) {
        const n = start + i;
        const one = await writeOneChapter(env, n, instruction, Number(args.words || args.targetWords) || 0);
        if (!one.ok) return { ...one, persistedPaths: [...allPaths, ...one.persistedPaths] };
        allPaths.push(...one.persistedPaths);
        observations.push(...(one.observations || []));
        crewTraces.push(one.meta?.crew);
    }

    return ok("write_chapters", allPaths, {
        workId: "default",
        observations,
        meta: { startChapter: start, count, crew: crewTraces.flat() },
    });
};

async function writeOneChapter(
    env: HarnessEnvironment,
    chapterNumber: number,
    instruction: string,
    targetWords = 0,
): Promise<ActionResult> {
    const path = chapterPath(chapterNumber);
    const crew = createCrewRun();
    env.onStage?.("prepare", `chapter ${chapterNumber}`);

    const [currentState, hooks, summaries, rules, outline, intent, focus, style, matrix, canon] = await Promise.all([
        readOptional(env, LONGFORM.currentState),
        readOptional(env, LONGFORM.hooks),
        readOptional(env, LONGFORM.summaries),
        readOptional(env, LONGFORM.writingRules),
        readOptional(env, LONGFORM.outline),
        readOptional(env, LONGFORM.authorIntent),
        readOptional(env, LONGFORM.currentFocus),
        readOptional(env, LONGFORM.styleSample),
        readOptional(env, LONGFORM.characterMatrix),
        readOptional(env, ".minimalist/canon/boundary.md"),
    ]);
    const volumes = await listVolumeDocuments(env.files);
    const activeVolume = resolveVolumeForChapter(volumes, chapterNumber);
    const volumeBlock = formatVolumesForPlanner(volumes, activeVolume);
    const materials = await retrieveRelevantMaterials(env, `${instruction} ${outline.slice(0, 200)} ${activeVolume?.title || ""}`);

    const planObj =
        (await runCrewJson<{
            title?: string;
            intent?: string;
            beats?: string[];
            hooksToTouch?: string[];
            pov?: string;
            mustKeep?: string[];
            mustAvoid?: string[];
            volumeIndex?: number;
        }>(
            env,
            crew,
            "planner",
            [
                `目标章号：${chapterNumber}`,
                activeVolume ? `当前卷：${activeVolume.title}（${activeVolume.path}）` : "",
                instruction ? `作者指令：${instruction}` : "",
                "—— 作者意图 ——",
                intent.slice(0, 1500),
                "—— 当前焦点 ——",
                focus.slice(0, 1500),
                "—— 大纲 ——",
                outline.slice(0, 4000),
                "—— 全部分卷（标注当前卷） ——",
                volumeBlock.slice(0, 8000),
                "—— 当前状态 ——",
                currentState.slice(0, 4000),
                "—— 伏笔 ——",
                hooks.slice(0, 3000),
                "—— 近章摘要 ——",
                summaries.slice(-3000),
            ]
                .filter(Boolean)
                .join("\n\n"),
        )) || { title: `第${chapterNumber}章`, intent: "", beats: [] };

    const composed = await runCrewJson<{ packageMd?: string }>(
        env,
        crew,
        "composer",
        [
            `章号：${chapterNumber}`,
            `规划：${JSON.stringify(planObj)}`,
            instruction ? `作者指令：${instruction}` : "",
            "【受保护·写作规则】",
            rules.slice(0, 2500),
            "【受保护·当前状态】",
            currentState.slice(0, 3500),
            "【伏笔】",
            hooks.slice(0, 2500),
            "【近章摘要】",
            summaries.slice(-2500),
            "【当前卷纲】",
            (activeVolume?.body || volumeBlock).slice(0, 2500),
            "【分卷总览】",
            volumeBlock.slice(0, 2500),
            "【文风指纹】",
            style.slice(0, 1500),
            "【角色矩阵】",
            matrix.slice(0, 1500),
            "【正典边界】",
            canon.slice(0, 1200),
            "【检索材料】",
            materials.slice(0, 2000),
            `必须保留：${(planObj.mustKeep || []).join("；")}`,
            `必须避免：${(planObj.mustAvoid || []).join("；")}`,
        ]
            .filter(Boolean)
            .join("\n\n"),
    );

    const contextPackage =
        composed?.packageMd?.trim() ||
        [
            `章号：${chapterNumber}`,
            `标题：${planObj.title || ""}`,
            `意图：${planObj.intent || ""}`,
            `节拍：${(planObj.beats || []).join(" / ")}`,
            "【受保护·写作规则】",
            rules.slice(0, 2500),
            "【受保护·当前状态】",
            currentState.slice(0, 3500),
        ].join("\n\n");

    const draft = await runCrewWorker(env, crew, "writer", contextPackage);
    const title = planObj.title || `第${chapterNumber}章`;
    const body = draft.trim().startsWith("#") ? draft.trim() : `# ${title}\n\n${draft.trim()}`;

    const settle = await runCrewJson<{
        summaryLine?: string;
        currentStateMd?: string;
        hooksMd?: string;
        observations?: string[];
        characterMatrixMd?: string;
        hookOps?: HookOps;
    }>(
        env,
        crew,
        "settler",
        [
            `章号：${chapterNumber}`,
            "—— 旧 current-state ——",
            currentState,
            "—— 旧 hooks ——",
            hooks,
            "—— 本章正文 ——",
            body.slice(0, 12000),
        ].join("\n\n"),
    );
    if (!settle) return fail("write_chapters", "Settle output was not valid JSON");

    const summaryLine =
        settle.summaryLine?.trim() ||
        `- 第${chapterNumber}章 ${title}：${(planObj.intent || "").slice(0, 80)}`;
    const prevSummaries = await readOptional(env, LONGFORM.summaries);
    const nextSummaries = `${prevSummaries.trim()}\n${summaryLine}\n`.replace(/^\n+/, "");

    let nextHooksMd = settle.hooksMd || hooks;
    let nextHooksJson = "";
    try {
        if (settle.hookOps) {
            const applied = applyHookOps(parseHooksMarkdown(hooks), settle.hookOps, chapterNumber);
            nextHooksMd = applied.markdown;
            nextHooksJson = applied.json;
        }
    } catch (error) {
        return fail("write_chapters", error instanceof Error ? error.message : String(error));
    }

    const reviewPath = `${LONGFORM.reviewsDir}/chapter-${String(chapterNumber).padStart(2, "0")}.md`;
    const audit = await runCrewJson<{ observations?: string[] }>(
        env,
        crew,
        "auditor",
        [
            "—— 写作规则 ——",
            rules.slice(0, 2000),
            "—— 当前状态（新） ——",
            (settle.currentStateMd || currentState).slice(0, 3000),
            "—— 正文 ——",
            body.slice(0, 8000),
        ].join("\n\n"),
    );
    throwIfAborted(env, "write_chapters cancelled before validate");
    const validation = await runCrewJson<{ ok?: boolean; issues?: string[]; reconciliationRequired?: boolean }>(
        env,
        crew,
        "validator",
        [
            "—— 旧状态 ——",
            currentState.slice(0, 2500),
            "—— 新状态 ——",
            (settle.currentStateMd || "").slice(0, 2500),
            "—— 正文摘要 ——",
            body.slice(0, 2500),
        ].join("\n\n"),
    );

    const reconciliationRequired = Boolean(validation?.reconciliationRequired) || validation?.ok === false;
    if (reconciliationRequired) {
        const holdPath = `${LONGFORM.runtimeDir}/chapter-${String(chapterNumber).padStart(2, "0")}.hold.md`;
        const holdReview = `${LONGFORM.reviewsDir}/chapter-${String(chapterNumber).padStart(2, "0")}.hold.md`;
        await commitAtomicFileSet(env.files, [
            { path: holdPath, content: `${body.trim()}\n` },
            {
                path: holdReview,
                content: [
                    `# 第${chapterNumber}章 校验未通过（未提交正史）`,
                    "",
                    ...(validation?.issues || ["reconciliationRequired"]).map((o, i) => `${i + 1}. ${o}`),
                    "",
                ].join("\n"),
            },
        ]);
        return fail("write_chapters", "validator blocked commit: reconciliation required", {
            observations: validation?.issues,
            meta: {
                chapterNumber,
                title,
                reconciliationRequired: true,
                heldPaths: [holdPath, holdReview],
                crew: crew.trace,
            },
        });
    }

    const metrics = countGlyphs(body);
    const lengthNote = lengthObservation(metrics.zhChars || metrics.glyphs, targetWords || undefined);
    const obs = [...(settle.observations || []), ...(audit?.observations || []), ...(validation?.issues || []), ...(lengthNote ? [lengthNote] : [])];
    const reviewMd = [
        `# 第${chapterNumber}章 审阅观察`,
        "",
        `生成于 ${new Date().toISOString()}`,
        "",
        ...(obs.length ? obs.map((o, i) => `${i + 1}. ${o}`) : ["（无重大连续性观察）"]),
        "",
    ].join("\n");

    env.onStage?.("persist", `chapter ${chapterNumber}`);
    throwIfAborted(env, "write_chapters cancelled before persist");
    const pad = String(chapterNumber).padStart(2, "0");
    const prevSnap = `${LONGFORM.runtimeDir}/chapter-${pad}.prev.md`;
    const prevBody = (await env.files.exists(path)) ? await env.files.readText(path) : "";
    const commit = await commitAtomicFileSet(env.files, [
        ...(prevBody ? [{ path: prevSnap, content: prevBody }] : [{ path: prevSnap, content: `${body.trim()}\n` }]),
        { path, content: `${body.trim()}\n` },
        { path: LONGFORM.currentState, content: settle.currentStateMd || currentState },
        { path: LONGFORM.hooks, content: nextHooksMd },
        ...(nextHooksJson ? [{ path: LONGFORM.hooksJson, content: nextHooksJson }] : []),
        ...(settle.characterMatrixMd ? [{ path: LONGFORM.characterMatrix, content: settle.characterMatrixMd }] : []),
        { path: LONGFORM.summaries, content: nextSummaries },
        { path: reviewPath, content: reviewMd },
        {
            path: `${LONGFORM.runtimeDir}/chapter-${pad}.intent.md`,
            content: [
                `# 第${chapterNumber}章意图`,
                "",
                planObj.intent || "",
                "",
                `节拍：${(planObj.beats || []).join(" / ")}`,
                `必须保留：${(planObj.mustKeep || []).join("；")}`,
                `必须避免：${(planObj.mustAvoid || []).join("；")}`,
                "",
            ].join("\n"),
        },
        {
            path: `${LONGFORM.runtimeDir}/chapter-${pad}.context.json`,
            content: JSON.stringify({ chapterNumber, title, plan: planObj, packageChars: contextPackage.length }, null, 2),
        },
        {
            path: `${LONGFORM.runtimeDir}/chapter-${pad}.trace.json`,
            content: JSON.stringify({ crew: crew.trace, metrics, lengthNote }, null, 2),
        },
    ]);
    if (!commit.ok) return fail("write_chapters", commit.error || "atomic commit failed");

    return ok("write_chapters", commit.written, {
        workId: "default",
        observations: obs,
        meta: { chapterNumber, title, plan: planObj, crew: crew.trace, reconciliationRequired: false, snapshot: prevSnap },
    });
}

export const reviewChapter: ActionHandler = async (env, args) => {
    const chapterNumber = Number(args.chapterNumber);
    if (!Number.isFinite(chapterNumber) || chapterNumber < 1) {
        return fail("review_chapter", "chapterNumber required");
    }
    const path = chapterPath(chapterNumber);
    if (!(await env.files.exists(path))) return fail("review_chapter", `Missing ${path}`);

    const [body, currentState, hooks, rules, canon] = await Promise.all([
        env.files.readText(path),
        readOptional(env, LONGFORM.currentState),
        readOptional(env, LONGFORM.hooks),
        readOptional(env, LONGFORM.writingRules),
        readOptional(env, ".minimalist/canon/boundary.md"),
    ]);

    const crew = createCrewRun();
    const parsed = await runCrewJson<{ observations?: string[] }>(
        env,
        crew,
        "auditor",
        [
            "—— 写作规则 ——",
            rules.slice(0, 2000),
            "—— 当前状态 ——",
            currentState.slice(0, 3000),
            "—— 伏笔 ——",
            hooks.slice(0, 2000),
            canon ? `—— 正典边界 ——\n${canon.slice(0, 2000)}` : "",
            "—— 正文 ——",
            body.slice(0, 14000),
        ].join("\n\n"),
    );
    const observations = parsed?.observations || [];

    const reviewPath = `${LONGFORM.reviewsDir}/chapter-${String(chapterNumber).padStart(2, "0")}.md`;
    const reviewMd = [
        `# 第${chapterNumber}章 审阅观察`,
        "",
        `生成于 ${new Date().toISOString()}`,
        "",
        ...observations.map((o, i) => `${i + 1}. ${o}`),
        "",
    ].join("\n");
    await env.files.writeText(reviewPath, reviewMd);
    return ok("review_chapter", [reviewPath], { workId: "default", observations, meta: { chapterNumber, crew: crew.trace } });
};

export const reviseChapter: ActionHandler = async (env, args) => {
    const chapterNumber = Number(args.chapterNumber);
    const mode = (String(args.mode || "polish") as ReviseMode) || "polish";
    const instruction = String(args.instruction || "").trim();
    if (!Number.isFinite(chapterNumber) || chapterNumber < 1) {
        return fail("revise_chapter", "chapterNumber required");
    }
    const path = chapterPath(chapterNumber);
    if (!(await env.files.exists(path))) return fail("revise_chapter", `Missing ${path}`);

    const body = await env.files.readText(path);
    const modeGuide: Record<ReviseMode, string> = {
        "spot-fix": "只做局部精确修补，尽量小改。",
        polish: "只改文笔表层：句式、节奏、感官细节；不改变事件与信息。",
        rewrite: "重写受影响段落，但保留权威设定与既定事实。",
        rework: "允许结构调整，但仍须与 current-state / hooks 可结算一致。",
        "anti-detect": "去 AI 套话与同步群众反应，保留情节与人设。",
    };

    const crew = createCrewRun();
    const revised = await runCrewWorker(
        env,
        crew,
        "reviser",
        [
            `模式：${mode}`,
            modeGuide[mode] || modeGuide.polish,
            instruction ? `作者附加要求：${instruction}` : "",
            "",
            body.slice(0, 16000),
        ].join("\n"),
    );

    const nextBody = revised.trim().startsWith("#") ? revised.trim() : body;
    const shouldResettle = mode === "rewrite" || mode === "rework";

    const mutations = [{ path, content: `${nextBody}\n` }];
    const observations: string[] = [`revise mode=${mode}`];

    if (shouldResettle) {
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
                `章号：${chapterNumber}`,
                "—— 旧状态 ——",
                currentState,
                "—— 旧伏笔 ——",
                hooks,
                "—— 新正文 ——",
                nextBody.slice(0, 12000),
            ].join("\n\n"),
        );
        try {
            if (!settle) throw new Error("no settle");
            if (settle.currentStateMd) mutations.push({ path: LONGFORM.currentState, content: settle.currentStateMd });
            if (settle.hooksMd) mutations.push({ path: LONGFORM.hooks, content: settle.hooksMd });
            if (settle.summaryLine) {
                const prev = await readOptional(env, LONGFORM.summaries);
                mutations.push({
                    path: LONGFORM.summaries,
                    content: `${prev.trim()}\n${settle.summaryLine}\n`.replace(/^\n+/, ""),
                });
            }
            if (Array.isArray(settle.observations)) observations.push(...settle.observations);
        } catch {
            observations.push("settle-after-revise failed to parse; prose saved only");
        }
    }

    const commit = await commitAtomicFileSet(env.files, mutations);
    if (!commit.ok) return fail("revise_chapter", commit.error || "atomic commit failed");
    return ok("revise_chapter", commit.written, { workId: "default", observations, meta: { chapterNumber, mode, crew: crew.trace } });
};

export const resyncChapterState: ActionHandler = async (env, args) => {
    const chapterNumber = Number(args.chapterNumber) || (await nextChapterNumber(env)) - 1;
    if (chapterNumber < 1) return fail("resync_chapter_state", "No chapter to resync");
    const path = chapterPath(chapterNumber);
    if (!(await env.files.exists(path))) return fail("resync_chapter_state", `Missing ${path}`);

    const body = await env.files.readText(path);
    const currentState = await readOptional(env, LONGFORM.currentState);
    const hooks = await readOptional(env, LONGFORM.hooks);

    const crew = createCrewRun();
    const settle = await runCrewJson<{
        currentStateMd?: string;
        hooksMd?: string;
        summaryLine?: string;
        observations?: string[];
    }>(env, crew, "settler", [`章号：${chapterNumber}`, currentState, hooks, body.slice(0, 14000)].join("\n\n---\n\n"));
    if (!settle) return fail("resync_chapter_state", "Invalid settle JSON");

    const prevSummaries = await readOptional(env, LONGFORM.summaries);
    const mutations: Array<{ path: string; content: string }> = [
        { path: LONGFORM.currentState, content: settle.currentStateMd || currentState },
        { path: LONGFORM.hooks, content: settle.hooksMd || hooks },
    ];
    if (settle.summaryLine) {
        mutations.push({
            path: LONGFORM.summaries,
            content: `${prevSummaries.trim()}\n${settle.summaryLine}\n`.replace(/^\n+/, ""),
        });
    }
    const commit = await commitAtomicFileSet(env.files, mutations);
    if (!commit.ok) return fail("resync_chapter_state", commit.error || "atomic commit failed");
    return ok("resync_chapter_state", commit.written, {
        workId: "default",
        observations: settle.observations || [],
        meta: { chapterNumber, crew: crew.trace },
    });
};

export const forecastBranches: ActionHandler = async (env, args) => {
    const readiness = await isLongformFoundationReady(env.files);
    if (!readiness.ready) return fail("forecast_branches", `Foundation not ready. Missing: ${readiness.missing.join(", ")}`);
    const count = Math.max(2, Math.min(Number(args.count) || 3, 5));
    const crew = createCrewRun();
    const currentState = await readOptional(env, LONGFORM.currentState);
    const hooks = await readOptional(env, LONGFORM.hooks);
    const summaries = await readOptional(env, LONGFORM.summaries);
    const parsed = await runCrewJson<{
        branches?: Array<{ id?: string; title?: string; beats?: string[]; characterDecisions?: string[]; risks?: string[]; intentFit?: string }>;
    }>(
        env,
        crew,
        "forecaster",
        [
            `生成 ${count} 条互不污染的未来分支。不要改写正史。`,
            String(args.instruction || ""),
            "—— 当前状态 ——",
            currentState.slice(0, 4000),
            "—— 伏笔 ——",
            hooks.slice(0, 2500),
            "—— 近章摘要 ——",
            summaries.slice(-2500),
        ].join("\n\n"),
    );
    const branches = parsed?.branches || [];
    const md = [
        "# 剧情推演（候选，未写入正史）",
        "",
        `生成于 ${new Date().toISOString()}`,
        "",
        ...branches.flatMap((b, i) => [
            `## 分支 ${b.id || i + 1} · ${b.title || "未命名"}`,
            `- 节拍：${(b.beats || []).join(" / ")}`,
            `- 人物决定：${(b.characterDecisions || []).join("；")}`,
            `- 风险：${(b.risks || []).join("；")}`,
            `- 与作者意图匹配：${b.intentFit || ""}`,
            "",
        ]),
        "> 采用某分支时只保存本文件为参考，不会自动改大纲或正文。",
        "",
    ].join("\n");
    const path = ".minimalist/forecast/latest.md";
    await env.files.writeText(path, md);
    return ok("forecast_branches", [path], {
        workId: "default",
        meta: { crew: crew.trace, branches },
        observations: ["Forecast is a candidate plan only; canon files were not mutated."],
    });
};

export const applyForecastToFocus: ActionHandler = async (env, args) => {
    const selected = ".minimalist/forecast/selected-branch-plan.md";
    const latest = ".minimalist/forecast/latest.md";
    const source = (await env.files.exists(selected)) ? selected : latest;
    if (!(await env.files.exists(source))) return fail("apply_forecast_to_focus", "no forecast to apply");
    const note = String(args.instruction || "把候选分支当作近章焦点，不改正史。");
    const body = await env.files.readText(source);
    await env.files.writeText(LONGFORM.currentFocus, `# 当前焦点（来自推演候选）\n\n${note}\n\n${body}\n`);
    return ok("apply_forecast_to_focus", [LONGFORM.currentFocus, source], {
        observations: ["Focus updated from forecast. Outline, chapters, and current-state were not mutated."],
    });
};

export const recoverChapter: ActionHandler = async (env, args) => {
    const n = Number(args.chapterNumber) || (await nextChapterNumber(env)) - 1;
    if (n < 1) return fail("recover_chapter", "no chapter");
    const snap = `${LONGFORM.runtimeDir}/chapter-${String(n).padStart(2, "0")}.prev.md`;
    if (!(await env.files.exists(snap))) return fail("recover_chapter", `no snapshot ${snap}`);
    const path = chapterPath(n);
    await env.files.writeText(path, await env.files.readText(snap));
    return ok("recover_chapter", [path, snap], { observations: [`Restored chapter ${n} from runtime snapshot.`] });
};

export const bookStatus: ActionHandler = async (env) => {
    const readiness = await isLongformFoundationReady(env.files);
    const next = await nextChapterNumber(env);
    const hooks = parseHooksMarkdown(await readOptional(env, LONGFORM.hooks));
    const open = hooks.filter((h) => h.status === "open" || h.status === "progressing");
    const path = ".minimalist/harness/status.md";
    await env.files.writeText(
        path,
        [
            "# 作品状态",
            "",
            `- 地基：${readiness.ready ? "就绪" : `缺 ${readiness.missing.join(", ")}`}`,
            `- 下一章：${next}`,
            `- 伏笔未回收：${open.length}`,
            ...open.map((h) => `  - ${h.id} ${h.content} (${h.status})`),
            "",
        ].join("\n"),
    );
    return ok("book_status", [path], {
        meta: { ready: readiness.ready, nextChapter: next, openHooks: open.map((h) => h.id) },
        observations: readiness.missing.map((m) => `missing ${m}`),
    });
};

async function retrieveRelevantMaterials(env: HarnessEnvironment, query: string): Promise<string> {
    try {
        const { searchMaterialsFts } = await import("../retrieval/fts-store");
        const { hits, engine } = await searchMaterialsFts(env.files, query, 3);
        if (!hits.length) return "";
        return [`〔检索引擎 ${engine}〕`, ...hits.map((item) => `来源 ${item.path}${item.purpose ? `（${item.purpose}）` : ""}\n${item.excerpt}`)].join(
            "\n\n",
        );
    } catch {
        return "";
    }
}
