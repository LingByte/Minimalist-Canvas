import { artifactRevisionFromPaths, commitAtomicFileSet } from "../atomic-commit";
import type { ActionHandler, ActionResult } from "../contracts";
import { createCrewRun, runCrewJson, runCrewWorkersParallel } from "../crew/run-worker";
import { isCrewRoleId, type CrewRoleId } from "../crew/roles";
import { ensureNovelContinuityLedger } from "../ledger-ensure";
import { LONGFORM } from "../paths";
import { writeChapters } from "./longform";
import { heuristicAigcScan } from "./detect-style";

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

function parseRoles(args: Record<string, unknown>, fallback: CrewRoleId[]): CrewRoleId[] {
    const raw = Array.isArray(args.roles) ? args.roles : args.role ? [args.role] : fallback;
    const roles: CrewRoleId[] = [];
    for (const item of raw) {
        const id = String(item || "").trim();
        if (isCrewRoleId(id) && !roles.includes(id)) roles.push(id);
    }
    return roles.length ? roles : fallback;
}

export const crewRoundtable: ActionHandler = async (env, args) => {
    const question = String(args.task || args.instruction || args.question || "").trim();
    if (!question) return fail("crew_roundtable", "question/task required");
    const roles = parseRoles(args, ["planner", "auditor", "radar", "writer"]);
    const crew = createCrewRun();
    const context = [
        question,
        "—— 大纲摘录 ——",
        (await readOptional(env, LONGFORM.outline)).slice(0, 2500),
        "—— 当前状态 ——",
        (await readOptional(env, LONGFORM.currentState)).slice(0, 2500),
    ].join("\n\n");
    const votes = await runCrewWorkersParallel(
        env,
        crew,
        roles.map((role) => ({ role, user: context })),
    );
    const synthesis = await runCrewJson<{ synthesisMd?: string; disagreements?: string[]; nextActions?: string[] }>(
        env,
        crew,
        "synthesizer",
        votes
            .map((vote) => `## ${vote.role}${vote.error ? ` (failed: ${vote.error})` : ""}\n${vote.text.slice(0, 4000)}`)
            .join("\n\n"),
    );
    const path = `.minimalist/harness/roundtable/${Date.now().toString(36)}.md`;
    const body = [
        "# 子 Agent 圆桌",
        "",
        `问题：${question}`,
        "",
        synthesis?.synthesisMd || "",
        "",
        "## 分歧",
        ...(synthesis?.disagreements || []).map((d) => `- ${d}`),
        "",
        "## 下一步",
        ...(synthesis?.nextActions || []).map((d) => `- ${d}`),
        "",
        "## 各工种原文",
        ...votes.flatMap((vote) => [`### ${vote.role}`, vote.error || vote.text, ""]),
    ].join("\n");
    await env.files.writeText(path, body);
    return ok("crew_roundtable", [path], {
        capabilityId: "workspace",
        meta: { crew: crew.trace, roles, votes: votes.map((v) => ({ role: v.role, error: v.error, chars: v.text.length })) },
        observations: ["Roundtable is consult-only; apply changes through production actions."],
    });
};

export const detectAigc: ActionHandler = async (env, args) => {
    const chapterNumber = Number(args.chapterNumber) || 0;
    let text = String(args.sourceText || "");
    let sourcePath = String(args.sourcePath || "");
    if (!text && chapterNumber) {
        sourcePath = `chapters/chapter-${String(chapterNumber).padStart(2, "0")}.md`;
    }
    if (!text && sourcePath && (await env.files.exists(sourcePath))) text = await env.files.readText(sourcePath);
    if (!text.trim()) return fail("detect_aigc", "sourceText, sourcePath or chapterNumber required");
    const heuristic = heuristicAigcScan(text);
    const crew = createCrewRun();
    const parsed = await runCrewJson<{
        score?: number;
        flags?: string[];
        spans?: Array<{ quote?: string; why?: string }>;
        summaryMd?: string;
    }>(env, crew, "detector", `启发式分数 ${heuristic.score}。标志：${JSON.stringify(heuristic.flags)}\n\n正文：\n${text.slice(0, 12000)}`);
    const score = Math.round(((parsed?.score ?? heuristic.score) + heuristic.score) / 2);
    const path = `.minimalist/detect/${sourcePath.replace(/[^\w.-]+/g, "_") || "excerpt"}.md`;
    const body = [
        `# AIGC / 套话检测`,
        "",
        `- 综合分数：${score}（启发式 ${heuristic.score}）`,
        `- 来源：${sourcePath || "inline"}`,
        "",
        parsed?.summaryMd || "",
        "",
        "## 启发式",
        ...heuristic.flags.map((f) => `- ${f.kind}: ${f.detail}`),
        "",
        "## 模型观察",
        ...(parsed?.flags || []).map((f) => `- ${f}`),
        ...(parsed?.spans || []).map((s) => `- 「${s.quote || ""}」${s.why ? ` — ${s.why}` : ""}`),
        "",
        "> 检测不改稿。去套话请用 revise_chapter mode=anti-detect。",
        "",
    ].join("\n");
    await env.files.writeText(path, body);
    return ok("detect_aigc", [path], {
        meta: { crew: crew.trace, score, heuristic },
        observations: [`AIGC heuristic score ${score}/100`],
    });
};

export const styleAnalyze: ActionHandler = async (env, args) => {
    let source = String(args.sourceText || "");
    const sourcePath = String(args.sourcePath || args.from || "");
    if (!source && sourcePath && (await env.files.exists(sourcePath))) source = await env.files.readText(sourcePath);
    if (!source.trim()) return fail("style_analyze", "sourcePath or sourceText required");
    const crew = createCrewRun();
    const parsed = await runCrewJson<{ fingerprintMd?: string; do?: string[]; dont?: string[] }>(
        env,
        crew,
        "stylist",
        source.slice(0, 14000),
    );
    if (!parsed) return fail("style_analyze", "Invalid stylist JSON");
    const path = ".minimalist/style/fingerprint.md";
    const body = [
        parsed.fingerprintMd || "# 文风指纹",
        "",
        "## 要做",
        ...(parsed.do || []).map((d) => `- ${d}`),
        "",
        "## 不要",
        ...(parsed.dont || []).map((d) => `- ${d}`),
        "",
    ].join("\n");
    await env.files.writeText(path, body);
    return ok("style_analyze", [path], { meta: { crew: crew.trace, sourcePath } });
};

export const styleImport: ActionHandler = async (env, args) => {
    const fingerprintPath = String(args.fingerprintPath || ".minimalist/style/fingerprint.md");
    if (!(await env.files.exists(fingerprintPath))) return fail("style_import", "fingerprint missing — run style_analyze first");
    const fp = await env.files.readText(fingerprintPath);
    await ensureNovelContinuityLedger(env.files, String(args.title || "Untitled"));
    const samplePath = ".minimalist/style-sample.md";
    const rules = await readOptional(env, LONGFORM.writingRules);
    const commit = await commitAtomicFileSet(env.files, [
        { path: samplePath, content: fp },
        {
            path: LONGFORM.writingRules,
            content: `${rules.trim()}\n\n## 导入文风（只作参考，不覆盖用户已写规则）\n\n见 \`${samplePath}\`。\n`,
        },
    ]);
    if (!commit.ok) return fail("style_import", commit.error || "commit failed");
    return ok("style_import", commit.written);
};

export const scheduleWrite: ActionHandler = async (env, args) => {
    const count = Math.max(1, Math.min(Number(args.count) || 3, 100));
    const mode = String(args.mode || (args.overnight ? "daemon" : "sync")).toLowerCase();
    const intervalMs =
        Number(args.intervalMs) ||
        (args.intervalMinutes != null ? Number(args.intervalMinutes) * 60_000 : mode === "daemon" ? 30 * 60_000 : 0);
    const dailyCap = Number(args.dailyCap) || (mode === "daemon" ? 8 : 0);
    const jobPath = ".minimalist/harness/schedule.json";

    const {
        SCHEDULE_DAEMON_PATH,
        buildScheduleJob,
        readScheduleJob,
        startScheduleDaemonLoop,
        writeScheduleJob,
    } = await import("../schedule-daemon");

    if (mode === "daemon" || mode === "overnight") {
        const existing = await readScheduleJob(env.files);
        const job = buildScheduleJob({
            count,
            intervalMs,
            dailyCap,
            maxRetries: Number(args.maxRetries) || 3,
            keepAlive: args.keepAlive !== false,
            args: { instruction: args.instruction, words: args.words, targetWords: args.targetWords },
            existing,
        });
        await writeScheduleJob(env.files, job);
        await env.files.writeText(
            jobPath,
            JSON.stringify({ status: "daemon", ref: SCHEDULE_DAEMON_PATH, count, intervalMs, dailyCap }, null, 2),
        );
        const { syncOvernightRelaunch } = await import("../schedule-daemon");
        const relaunch = await syncOvernightRelaunch(env.files, {
            enabled: Boolean(job.keepAlive),
            intervalMinutes: Math.max(5, Math.round(intervalMs / 60_000) || 30),
            projectId: env.projectId,
        });
        // Loop starts when ScheduleDaemonHost registers env; kick best-effort now.
        startScheduleDaemonLoop(env.projectId);
        return ok("schedule_write", [SCHEDULE_DAEMON_PATH, jobPath], {
            meta: { mode: "daemon", job, relaunch },
            observations: [
                `Overnight daemon queued ${count} chapter(s); interval ${Math.round(intervalMs / 60000)}m; dailyCap ${dailyCap || "∞"}; retries ${job.maxRetries}.`,
                "Job persists in .minimalist/harness/schedule-daemon.json; resumes when the app is open (waits for model if needed).",
                relaunch.ok
                    ? "macOS LaunchAgent installed to reopen the app so overnight jobs continue after quit."
                    : `Relaunch agent: ${relaunch.detail}`,
            ],
        });
    }

    // Sync batch (blocking) — still mirrors progress into daemon file for observability.
    const job = buildScheduleJob({ count, intervalMs: 0, dailyCap: 0, args });
    job.status = "running";
    await writeScheduleJob(env.files, job);
    const log: Array<Record<string, unknown>> = [];
    const persisted: string[] = [SCHEDULE_DAEMON_PATH, jobPath];
    for (let i = 0; i < count; i++) {
        if (env.signal?.aborted) {
            job.status = "aborted";
            job.updatedAt = new Date().toISOString();
            await writeScheduleJob(env.files, job);
            await env.files.writeText(jobPath, JSON.stringify({ status: "aborted", done: i, count }, null, 2));
            return fail("schedule_write", `aborted after ${i} chapters`);
        }
        env.onStage?.("schedule_write", `${i + 1}/${count}`);
        const result = await writeChapters(env, { ...args, count: 1, source: "explicit" });
        log.push({ i, ok: result.ok, error: result.error, paths: result.persistedPaths });
        persisted.push(...result.persistedPaths);
        job.done = i + 1;
        job.remaining = count - i - 1;
        job.log.push({ at: new Date().toISOString(), ok: result.ok, error: result.error });
        if (!result.ok) {
            job.status = "failed";
            job.lastError = result.error;
            await writeScheduleJob(env.files, job);
            await env.files.writeText(
                jobPath,
                JSON.stringify({ status: "failed", done: i, count, error: result.error, log }, null, 2),
            );
            return { ...result, actionId: "schedule_write", persistedPaths: [...new Set(persisted)] };
        }
        await writeScheduleJob(env.files, job);
    }
    job.status = "done";
    job.remaining = 0;
    job.updatedAt = new Date().toISOString();
    await writeScheduleJob(env.files, job);
    await env.files.writeText(
        jobPath,
        JSON.stringify({ status: "done", done: count, count, finishedAt: new Date().toISOString(), log }, null, 2),
    );
    return ok("schedule_write", [...new Set(persisted)], {
        meta: { mode: "sync", count, log },
        observations: [`Sync schedule wrote ${count} chapter(s).`],
    });
};

export const selectForecastBranch: ActionHandler = async (env, args) => {
    const latest = ".minimalist/forecast/latest.md";
    const latestJson = ".minimalist/forecast/latest.json";
    if (!(await env.files.exists(latest)) && !(await env.files.exists(latestJson))) {
        return fail("select_forecast_branch", "no forecast — run forecast_branches first");
    }
    const want = String(args.branchId || args.id || "").trim();
    let pickedMd = "";
    let pickedId = want || "1";
    if (await env.files.exists(latestJson)) {
        try {
            const data = JSON.parse(await env.files.readText(latestJson)) as {
                branches?: Array<{ id?: string; title?: string; beats?: string[]; risks?: string[]; intentFit?: string; characterDecisions?: string[] }>;
            };
            const branches = data.branches || [];
            const hit = want
                ? branches.find((b) => String(b.id) === want || (b.title || "").includes(want))
                : branches[0];
            if (hit) {
                pickedId = String(hit.id || pickedId);
                pickedMd = [
                    `分支 ${hit.id} · ${hit.title || ""}`,
                    `- 节拍：${(hit.beats || []).join(" / ")}`,
                    `- 人物决定：${(hit.characterDecisions || []).join("；")}`,
                    `- 风险：${(hit.risks || []).join("；")}`,
                    `- 与作者意图匹配：${hit.intentFit || ""}`,
                ].join("\n");
            }
        } catch {
            /* fall through to md */
        }
    }
    if (!pickedMd && (await env.files.exists(latest))) {
        const md = await env.files.readText(latest);
        const blocks = md.split(/^## /m).slice(1);
        const picked = want ? blocks.find((b) => b.includes(want) || b.startsWith(`分支 ${want}`)) : blocks[0];
        if (!picked) return fail("select_forecast_branch", `branch not found: ${want || "(first)"}`);
        pickedMd = picked.trim();
    }
    if (!pickedMd) return fail("select_forecast_branch", `branch not found: ${want || "(first)"}`);
    const path = ".minimalist/forecast/selected-branch-plan.md";
    const selectedJson = ".minimalist/forecast/selected.json";
    await env.files.writeText(
        path,
        `# 已选候选计划（不正史）\n\n选中：${pickedId}\n\n## ${pickedMd}\n`,
    );
    await env.files.writeText(selectedJson, JSON.stringify({ branchId: pickedId, selectedAt: new Date().toISOString() }, null, 2));
    return ok("select_forecast_branch", [path, latest, selectedJson].filter(Boolean), {
        observations: ["Selected branch is a candidate plan only; canon files were not mutated."],
        meta: { branchId: pickedId },
    });
};

export const analyticsSnapshot: ActionHandler = async (env) => {
    const { countGlyphs, buildLengthBill } = await import("../length-metrics");
    const listing = await env.files.list("chapters").catch(() => ({ files: [] as string[], directories: [] as string[] }));
    const chapters = listing.files.filter((f) => /chapter-\d+\.md$/i.test(f.split("/").pop() || "")).sort();
    let targetWords = 0;
    try {
        if (await env.files.exists(".minimalist/harness/project.json")) {
            const proj = JSON.parse(await env.files.readText(".minimalist/harness/project.json")) as { targetWords?: number };
            targetWords = Number(proj.targetWords) || 0;
        }
    } catch {
        /* ignore */
    }
    const rows: string[] = ["| 章 | 字数 | 区间 |", "| --- | ---: | --- |"];
    const chapterMetrics: Array<Record<string, unknown>> = [];
    let words = 0;
    for (const file of chapters) {
        const rel = file.startsWith("chapters/") ? file : `chapters/${file}`;
        const text = await env.files.readText(rel);
        const metrics = countGlyphs(text);
        const actual = metrics.zhChars || metrics.glyphs;
        words += actual;
        const bill = buildLengthBill(actual, targetWords || undefined);
        const band =
            !targetWords
                ? "—"
                : bill.inSoftRange
                  ? "软区间内"
                  : bill.inHardRange
                    ? "硬区间内·偏软"
                    : "超硬区间";
        rows.push(`| ${rel} | ${actual} | ${band} |`);
        chapterMetrics.push({ path: rel, ...metrics, length: bill });
        const pad = (rel.match(/chapter-(\d+)/i) || [])[1];
        if (pad) {
            const tracePath = `.minimalist/runtime/chapter-${pad}.trace.json`;
            if (await env.files.exists(tracePath)) {
                try {
                    const trace = JSON.parse(await env.files.readText(tracePath)) as { length?: unknown };
                    if (trace.length) chapterMetrics[chapterMetrics.length - 1].traceLength = trace.length;
                } catch {
                    /* ignore */
                }
            }
        }
    }
    const reviews = await env.files.list(".minimalist/reviews").catch(() => ({ files: [] as string[], directories: [] as string[] }));
    const path = ".minimalist/analytics/snapshot.md";
    const jsonPath = ".minimalist/analytics/snapshot.json";
    const targetNote = targetWords
        ? `- 目标字数：${targetWords}（软 ±15% / 硬 ±30%；超标只记 observation，不截断）`
        : `- 目标字数：未设置（可在 project.json 写 targetWords）`;
    await env.files.writeText(
        path,
        [
            `# 作品观测`,
            "",
            `- 章数：${chapters.length}`,
            `- 合计字数：${words}`,
            targetNote,
            `- 审稿记录：${reviews.files.length}`,
            "",
            ...rows,
            "",
        ].join("\n"),
    );
    await env.files.writeText(
        jsonPath,
        JSON.stringify(
            {
                version: 1,
                at: new Date().toISOString(),
                chapterCount: chapters.length,
                words,
                targetWords: targetWords || undefined,
                chapters: chapterMetrics,
            },
            null,
            2,
        ),
    );
    return ok("analytics_snapshot", [path, jsonPath], {
        meta: { chapterCount: chapters.length, words, targetWords, chapters: chapterMetrics },
        observations: targetWords
            ? [`目标 ${targetWords}；合计 ${words}。超区间只观测不截断。`]
            : [`合计 ${words} 字；未设目标区间。`],
    });
};
