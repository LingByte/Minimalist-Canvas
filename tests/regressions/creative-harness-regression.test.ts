import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { detectCreativeActionIntent } from "../../src/features/canvas/lib/agent/builtin-agent-harness";
import { mergeProjectSkills } from "../../src/features/canvas/lib/agent/project-workspace-skills";
import { finalizeInterruptedToolMessages } from "../../src/features/canvas/lib/canvas/builtin-agent-threads";
import {
    applyThreadFocusToArgs,
    commitAtomicFileSet,
    createMemoryHarnessFileStore,
    ensureNovelContinuityLedger,
    executeHarnessAction,
    getRegisteredAction,
    isCreateBookArchitectComplete,
    listRegisteredActions,
    mergeFocusFromActionResult,
    twoThreadsCanTargetDifferentChapters,
} from "../../src/features/canvas/lib/creative-harness";
import type { AgentChatItem } from "../../src/features/canvas/stores/use-agent-store";

const root = path.resolve(import.meta.dirname, "../..");

/** ≥120 substantive chars so create_book's hollow-output guard sees a real foundation. */
const FOUNDATION_FILLER = "主角离家出走，进入边城，结识伙伴，发现遗迹的秘密，局势逐步升级。".repeat(6);
const HOOKS_TABLE = "# 伏笔池\n\n| h1 | 城门咒 | 1 | open |\n| h2 | 遗迹钥匙 | 1 | open |\n";

describe("creative harness parity", () => {
    it("registers the full creative harness action surface", () => {
        const ids = listRegisteredActions().map((a) => a.actionId).sort();
        expect(ids).toEqual(
            [
                "adopt_work_revision",
                "analytics_snapshot",
                "apply_author_edit_scopes",
                "apply_forecast_to_focus",
                "bind_reference_novel",
                "book_status",
                "commit_rewrite_workspace",
                "configure_notify",
                "configure_research_api",
                "connect_choice",
                "continuation_import",
                "cover_revise",
                "create_book",
                "crew_roundtable",
                "delete_latest_chapter",
                "detect_aigc",
                "discard_rewrite_workspace",
                "draft_structure",
                "export_manuscript",
                "fanfic_create",
                "forecast_branches",
                "generate_cover",
                "get_forecast",
                "grep_workspace",
                "illustrate_play",
                "imitation_create",
                "import_canon",
                "import_chapters",
                "import_story",
                "ingest_material",
                "inspect_play",
                "inspect_story_graph",
                "inspect_work",
                "interactive_film_create",
                "list_artifact_revisions",
                "list_crew_models",
                "list_works",
                "market_research",
                "patch_chapter_text",
                "play_edit",
                "play_revise",
                "play_start",
                "play_step",
                "preview_rewrite_workspace",
                "propose_author_edit_scope",
                "recover_chapter",
                "refresh_fanfic_canon",
                "remove_node",
                "rename_entity",
                "replace_chapter_text",
                "replace_work_artifact",
                "retrieve_material",
                "revalidate_held_chapter",
                "resync_chapter_state",
                "review_chapter",
                "revise_chapter",
                "revise_foundation",
                "rewrite_chapter",
                "run_novel_pipeline",
                "schedule_write",
                "script_create",
                "script_revise",
                "select_forecast_branch",
                "set_author_intent",
                "set_crew_models",
                "set_current_focus",
                "short_fiction_revise",
                "short_fiction_run",
                "spawn_crew_worker",
                "spinoff_create",
                "storyboard_create",
                "storyboard_revise",
                "style_analyze",
                "style_import",
                "translation_create",
                "translation_export",
                "translation_revise",
                "write_chapters",
                "write_truth_file",
            ].sort(),
        );
        expect(getRegisteredAction("nope")).toBeUndefined();
    });

    it("rolls back atomic commits on failure", async () => {
        const files = createMemoryHarnessFileStore({ "a.md": "old-a", "b.md": "old-b" });
        let n = 0;
        const flaky: typeof files = {
            ...files,
            async writeText(relativePath, content) {
                n += 1;
                if (n === 2) throw new Error("boom");
                return files.writeText(relativePath, content);
            },
        };
        const result = await commitAtomicFileSet(flaky, [
            { path: "a.md", content: "new-a" },
            { path: "b.md", content: "new-b" },
        ]);
        expect(result.ok).toBe(false);
        expect(await files.readText("a.md")).toBe("old-a");
        expect(await files.readText("b.md")).toBe("old-b");
    });

    it("parses fenced or wrapped JSON from crew workers", async () => {
        const { parseJsonObject } = await import("../../src/features/canvas/lib/creative-harness/json-extract");
        expect(
            parseJsonObject<{ outlineMd?: string }>(
                [
                    "下面是你要的地基：",
                    "",
                    "```json",
                    '{"outlineMd":"# 大纲","worldViewMd":"# 世界观"}',
                    "```",
                    "",
                    "如果需要我可以继续细化。",
                ].join("\n"),
            ),
        ).toEqual({ outlineMd: "# 大纲", worldViewMd: "# 世界观" });
        expect(parseJsonObject<{ ok?: boolean }>("说明：{\"ok\":true}\n已完成。")).toEqual({ ok: true });
        // Reasoning models may inline <think> blocks; the payload after them must win.
        expect(
            parseJsonObject<{ ok?: boolean }>("<think>{\"ok\":false} 先想想</think>\n```json\n{\"ok\":true}\n```"),
        ).toEqual({ ok: true });
        // A truncated payload is never "repaired" into something it is not.
        expect(parseJsonObject<{ ok?: boolean }>("{\"ok\":true")).toBe(null);
    });

    it("repairs invalid foundation output with a second JSON pass", async () => {
        const files = createMemoryHarnessFileStore({});
        let calls = 0;
        const result = await executeHarnessAction({
            actionId: "create_book",
            args: { title: "测试书", brief: "少年冒险" },
            env: {
                projectId: "book",
                files,
                llm: async () => {
                    calls += 1;
                    if (calls === 1) return "下面是地基草案：主角先离家，再入城，最后见到遗迹。";
                    return JSON.stringify({
                        outlineMd: `# 大纲\n\n- 离家\n- 入城\n- 遗迹\n\n${FOUNDATION_FILLER}`,
                        worldViewMd: `# 世界观\n\n${FOUNDATION_FILLER}`,
                        writingRulesMd: `# 写作规则\n\n${FOUNDATION_FILLER}`,
                        currentStateMd: `# 当前状态\n\n${FOUNDATION_FILLER}`,
                        hooksMd: HOOKS_TABLE,
                        volume01Md: "# 第1卷\n",
                        authorIntentMd: "# 作者意图\n",
                        currentFocusMd: "# 当前焦点\n",
                        characterCards: [],
                    });
                },
            },
        });
        expect(result.ok).toBe(true);
        expect(calls).toBe(2);
        expect(await files.readText(".minimalist/outline.md")).toContain("离家");
    });

    it("detects chat intents for novel pipeline goals", () => {
        expect(detectCreativeActionIntent("从零帮我写到第3章并审一下")).toBe(true);
        expect(detectCreativeActionIntent("连写两章")).toBe(true);
        expect(detectCreativeActionIntent("跑完整条线")).toBe(true);
        expect(detectCreativeActionIntent("今天天气如何")).toBe(false);
    });

    it("run_novel_pipeline creates foundation then writes a chapter", async () => {
        const files = createMemoryHarnessFileStore({});
        const result = await executeHarnessAction({
            actionId: "run_novel_pipeline",
            args: { count: 1, title: "管道书", brief: "少年离家冒险", review: true },
            env: {
                projectId: "pipe",
                files,
                llm: async ({ system }) => {
                    if (system.includes("Architect") || system.includes("架构")) {
                        return JSON.stringify({
                            outlineMd: `# 大纲\n\n- 离家\n\n${FOUNDATION_FILLER}`,
                            worldViewMd: `# 世界观\n\n${FOUNDATION_FILLER}`,
                            writingRulesMd: `# 写作规则\n\n${FOUNDATION_FILLER}`,
                            currentStateMd: `# 当前状态\n\n${FOUNDATION_FILLER}`,
                            hooksMd: HOOKS_TABLE,
                            volume01Md: "# 第1卷\n",
                            authorIntentMd: "# 作者意图\n",
                            currentFocusMd: "# 当前焦点\n",
                            characterCards: [],
                        });
                    }
                    if (system.includes("Planner") || system.includes("规划代理")) {
                        return JSON.stringify({ title: "开端", intent: "出发", beats: ["上路"], pov: "主角" });
                    }
                    if (system.includes("Composer") || system.includes("编排代理")) {
                        return JSON.stringify({ packageMd: "包", selected: [], dropped: [] });
                    }
                    if (system.includes("Writer") || system.includes("写作代理")) {
                        return "# 开端\n\n他走出了城门。";
                    }
                    if (system.includes("Settler") || system.includes("结算代理")) {
                        return JSON.stringify({
                            summaryLine: "- 第1章 开端：走出城门",
                            currentStateMd: "# state\nloc: 城外",
                            hooksMd: "# hooks\n",
                            observations: [],
                        });
                    }
                    if (system.includes("Auditor") || system.includes("审稿代理")) {
                        return JSON.stringify({ observations: ["节奏尚可"] });
                    }
                    if (system.includes("Reviser") || system.includes("修订")) {
                        return "# 开端\n\n他缓缓走出了城门。";
                    }
                    return JSON.stringify({ ok: true, issues: [], reconciliationRequired: false });
                },
            },
        });

        expect(result.ok).toBe(true);
        expect(result.actionId).toBe("run_novel_pipeline");
        expect(result.persistedPaths).toContain("chapters/chapter-01.md");
        expect(result.persistedPaths).toContain(".minimalist/outline.md");
        expect(result.persistedPaths.some((p) => p.includes("reviews/chapter-01"))).toBe(true);
        expect(await files.readText("chapters/chapter-01.md")).toContain("走出了城门");
        expect(result.meta?.chapterNumber).toBe(1);
        expect((result.meta?.stages as string[]) || []).toContain("create_book");
        expect((result.meta?.stages as string[]) || []).toContain("write_chapters");
        expect((result.meta?.stages as string[]) || []).toContain("review_chapter");

        const focus = mergeFocusFromActionResult(undefined, result);
        expect(focus.profileId).toBe("longform-novel");
        expect(focus.chapterPath).toBe("chapters/chapter-01.md");
    });

    it("write_chapters settles ledger without rewriting via auditor-only path", async () => {
        const files = createMemoryHarnessFileStore({
            ".minimalist/project.json": JSON.stringify({ kind: "novel", title: "T" }),
            ".minimalist/outline.md": "# o",
            ".minimalist/writing-rules.md": "# r",
            ".minimalist/current-state.md": "# state\nloc: A",
            ".minimalist/hooks.md": "# hooks\n",
            ".minimalist/chapter-summaries.md": "",
            ".minimalist/volumes/volume-01.md": "# v1",
        });

        const result = await executeHarnessAction({
            actionId: "write_chapters",
            args: { count: 1 },
            env: {
                projectId: "test",
                files,
                llm: async ({ system }) => {
                    if (system.includes("Planner") || system.includes("规划代理")) {
                        return JSON.stringify({ title: "开端", intent: "出发", beats: ["上路"], pov: "主角" });
                    }
                    if (system.includes("Composer") || system.includes("编排代理")) {
                        return JSON.stringify({ packageMd: "受保护状态：城内", selected: [], dropped: [] });
                    }
                    if (system.includes("Writer") || system.includes("写作代理")) {
                        return "# 开端\n\n他走出了城门。";
                    }
                    if (system.includes("Settler") || system.includes("结算代理")) {
                        return JSON.stringify({
                            summaryLine: "- 第1章 开端：走出城门",
                            currentStateMd: "# state\nloc: 城外",
                            hooksMd: "# hooks\n| h1 | 城门咒 | 1 | open |",
                            observations: ["注意：城门咒尚未兑现"],
                        });
                    }
                    if (system.includes("Auditor") || system.includes("审稿代理")) {
                        return JSON.stringify({ observations: ["注意：城门咒尚未兑现"] });
                    }
                    return JSON.stringify({ ok: true, issues: [], reconciliationRequired: false });
                },
            },
        });

        expect(result.ok).toBe(true);
        expect(result.persistedPaths).toContain("chapters/chapter-01.md");
        expect(result.persistedPaths).toContain(".minimalist/current-state.md");
        expect(result.persistedPaths).toContain(".minimalist/runtime/chapter-01.prev.md");
        expect(await files.readText("chapters/chapter-01.md")).toContain("走出了城门");
        expect(await files.readText(".minimalist/current-state.md")).toContain("城外");
        expect(result.observations?.[0]).toMatch(/城门咒/);
        // Prose stays the draft; observations live beside it
        expect(await files.readText(".minimalist/reviews/chapter-01.md")).toContain("城门咒");
        const crew = (result.meta?.crew as Array<{ role: string }>) || [];
        // The ledger is validated before anything derives from it (auditor included).
        expect(crew.map((step) => step.role)).toEqual(["planner", "composer", "writer", "settler", "validator", "auditor"]);
    });

    it("keeps sub-agent sessions isolated from parent chat", async () => {
        const files = createMemoryHarnessFileStore({
            ".minimalist/project.json": "{}",
            ".minimalist/outline.md": "# o",
            ".minimalist/writing-rules.md": "# r",
            ".minimalist/current-state.md": "# s",
            ".minimalist/hooks.md": "# h",
            ".minimalist/volumes/volume-01.md": "# v",
        });
        const systems: string[] = [];
        await executeHarnessAction({
            actionId: "write_chapters",
            args: { count: 1 },
            env: {
                projectId: "iso",
                files,
                llm: async ({ system }) => {
                    systems.push(system);
                    if (system.includes("Writer") || system.includes("写作代理")) return "# t\n\n正文";
                    if (system.includes("Planner") || system.includes("规划代理")) {
                        return JSON.stringify({ title: "t", intent: "i", beats: [] });
                    }
                    if (system.includes("Composer") || system.includes("编排")) return JSON.stringify({ packageMd: "p" });
                    if (system.includes("Settler") || system.includes("结算")) {
                        return JSON.stringify({ summaryLine: "- x", currentStateMd: "# s", hooksMd: "# h", observations: [] });
                    }
                    return JSON.stringify({ observations: [], ok: true, issues: [], reconciliationRequired: false });
                },
            },
        });
        expect(systems.length).toBeGreaterThanOrEqual(6);
        expect(systems.every((s) => !s.includes("You are 至简画布, the Creative Harness agent"))).toBe(true);
        expect(systems.some((s) => s.includes("规划代理"))).toBe(true);
        expect(await files.exists(".minimalist/harness/trajectories.jsonl")).toBe(true);
    });

    it("applies live sub-agent events onto a card list", async () => {
        const { applySubAgentEvent } = await import("../../src/features/canvas/lib/creative-harness/crew/events");
        let cards = applySubAgentEvent([], { type: "start", runId: "r1", role: "planner", titleZh: "规划代理" });
        cards = applySubAgentEvent(cards, { type: "delta", runId: "r1", role: "planner", titleZh: "规划代理", text: "..." });
        cards = applySubAgentEvent(cards, { type: "end", runId: "r1", role: "planner", titleZh: "规划代理", text: "done" });
        expect(cards).toHaveLength(1);
        expect(cards[0].status).toBe("completed");
    });

    it("runs isolated sub-agents in parallel for a roundtable", async () => {
        const files = createMemoryHarnessFileStore({
            ".minimalist/outline.md": "# o",
            ".minimalist/current-state.md": "# s",
        });
        const started: string[] = [];
        const result = await executeHarnessAction({
            actionId: "crew_roundtable",
            args: { task: "下一章要不要摊牌", roles: ["planner", "auditor"] },
            env: {
                projectId: "rt",
                files,
                llm: async ({ system }) => {
                    started.push(system.slice(0, 12));
                    if (system.includes("合成")) {
                        return JSON.stringify({ synthesisMd: "先摊牌", disagreements: [], nextActions: ["write_chapters"] });
                    }
                    return "意见";
                },
            },
        });
        expect(result.ok).toBe(true);
        expect(result.persistedPaths[0]).toMatch(/roundtable/);
        expect((result.meta?.roles as string[]).sort()).toEqual(["auditor", "planner"]);
    });

    it("writes a heuristic AIGC report without mutating chapters", async () => {
        const files = createMemoryHarnessFileStore({
            "chapters/chapter-01.md": "他不禁笑了。空气仿佛凝固。他不禁又笑了。目光深邃。他不禁第三次笑了。",
        });
        const result = await executeHarnessAction({
            actionId: "detect_aigc",
            args: { chapterNumber: 1 },
            env: {
                projectId: "d",
                files,
                llm: async () => JSON.stringify({ score: 70, flags: ["套话"], spans: [], summaryMd: "偏套话" }),
            },
        });
        expect(result.ok).toBe(true);
        expect(await files.readText("chapters/chapter-01.md")).toContain("不禁");
        expect(Number((result.meta as { score?: number })?.score)).toBeGreaterThan(0);
    });

    it("splits imported manuscripts on chapter headings", async () => {
        const { splitImportedChapters } = await import("../../src/features/canvas/lib/creative-harness/chapter-split");
        const parts = splitImportedChapters("第1章 开端\n出门。\n第2章 雨\n下雨。");
        expect(parts.map((p) => p.number)).toEqual([1, 2]);
        const files = createMemoryHarnessFileStore({});
        const result = await executeHarnessAction({
            actionId: "import_chapters",
            args: { sourceText: "第1章 开端\n出门。\n第2章 雨\n下雨。" },
            env: { projectId: "imp", files, llm: async () => "{}" },
        });
        expect(result.ok).toBe(true);
        expect(await files.readText("chapters/chapter-02.md")).toContain("下雨");
    });

    it("patches chapter text without rewriting the rest", async () => {
        const files = createMemoryHarnessFileStore({ "chapters/chapter-01.md": "# 一\n\n他走出了城门。\n" });
        const result = await executeHarnessAction({
            actionId: "patch_chapter_text",
            args: { chapterNumber: 1, find: "城门", replace: "寨门" },
            env: { projectId: "p", files, llm: async () => "" },
        });
        expect(result.ok).toBe(true);
        expect(await files.readText("chapters/chapter-01.md")).toContain("寨门");
        expect(await files.readText(".minimalist/runtime/chapter-01.prev.md")).toContain("城门");
    });

    it("skips unknown hook ids in settlement ops and settles adds before touches", async () => {
        const { applyHookOps } = await import("../../src/features/canvas/lib/creative-harness/hook-ledger");
        const ghost = applyHookOps([], { mention: ["ghost"], resolve: ["H001"] }, 1);
        expect(ghost.hooks).toEqual([]);
        expect(ghost.skipped).toEqual(["mention ghost: unknown id", "resolve H001: unknown id"]);
        // A chapter that plants a hook and touches it in the same pass must settle, not be rejected.
        const sameChapter = applyHookOps([], { add: [{ id: "h9", content: "城门咒", payoff: "兑现" }], mention: ["h9"] }, 2);
        expect(sameChapter.skipped).toEqual([]);
        expect(sameChapter.hooks[0].status).toBe("progressing");
        const applied = applyHookOps([], { add: [{ content: "城门咒", payoff: "兑现" }] }, 2);
        expect(applied.hooks[0].status).toBe("open");
        expect(applied.markdown).toContain("城门咒");
    });

    it("reports book status from the ledger", async () => {
        const files = createMemoryHarnessFileStore({
            ".minimalist/project.json": "{}",
            ".minimalist/outline.md": "# o",
            ".minimalist/writing-rules.md": "# r",
            ".minimalist/current-state.md": "# s",
            ".minimalist/hooks.md": "| h1 | 咒 | 1 | open |\n",
            ".minimalist/volumes/volume-01.md": "# v",
        });
        const result = await executeHarnessAction({
            actionId: "book_status",
            env: { projectId: "st", files, llm: async () => "" },
        });
        expect(result.ok).toBe(true);
        expect((result.meta as { openHooks?: string[] }).openHooks).toContain("h1");
    });

    it("resolves the latest Play work when workId is omitted", async () => {
        const { resolveWorkRoot } = await import("../../src/features/canvas/lib/creative-harness/resolve-work");
        const files = createMemoryHarnessFileStore({
            "works/play-old/work.json": JSON.stringify({ profileId: "interactive-world" }),
            "works/play-new/work.json": JSON.stringify({ profileId: "interactive-world" }),
            "works/play-new/source/world-state.json": "{}",
        });
        const root = await resolveWorkRoot(files, {}, { profileId: "interactive-world", prefix: "play-" });
        expect(root).toBe("works/play-new");
        const revise = await executeHarnessAction({
            actionId: "play_revise",
            args: { instruction: "把天气改成雨夜" },
            env: {
                projectId: "p",
                files,
                llm: async () => JSON.stringify({ worldState: { weather: "rain" }, narration: "雨", options: [] }),
            },
        });
        expect(revise.ok).toBe(true);
        expect(revise.workId).toBe("works/play-new");
    });

    it("exposes the InkOS-style multi-agent roster", async () => {
        const { CREW_ROSTER } = await import("../../src/features/canvas/lib/creative-harness/crew/roles");
        expect(CREW_ROSTER.map((role) => role.id)).toContain("planner");
        expect(CREW_ROSTER.map((role) => role.id)).toContain("writer");
        expect(CREW_ROSTER.map((role) => role.id)).toContain("settler");
        expect(CREW_ROSTER.length).toBeGreaterThanOrEqual(12);
    });

    it("keeps per-thread chapter targets isolated", () => {
        expect(
            twoThreadsCanTargetDifferentChapters(
                { chapterPath: "chapters/chapter-01.md" },
                { chapterPath: "chapters/chapter-02.md" },
            ),
        ).toBe(true);
        const args = applyThreadFocusToArgs("review_chapter", {}, { chapterPath: "chapters/chapter-03.md" });
        expect(args.chapterNumber).toBe(3);
        expect(applyThreadFocusToArgs("review_chapter", { chapterNumber: 9 }, { chapterPath: "chapters/chapter-03.md" }).chapterNumber).toBe(9);
    });

    it("ensure ledger fills missing hooks only", async () => {
        const files = createMemoryHarnessFileStore({
            ".minimalist/current-state.md": "KEEP-ME",
            ".minimalist/project.json": "{}",
            ".minimalist/outline.md": "# o",
            ".minimalist/world-view.md": "# w",
            ".minimalist/writing-rules.md": "# r",
            ".minimalist/chapter-summaries.md": "",
            ".minimalist/style-sample.md": "",
            ".minimalist/volumes/volume-01.md": "# v",
            ".minimalist/characters/_template.md": "# t",
            ".minimalist/characters/README.md": "# c",
            ".minimalist/AGENTS.md": "# a",
            ".minimalist/skills/novel-continuity/SKILL.md": "# s",
            ".minimalist/skills/humanizer-chinese/SKILL.md": "# h",
            ".minimalist/skills/aigc-check/SKILL.md": "# c",
        });
        const { created } = await ensureNovelContinuityLedger(files, "TestBook");
        expect(created.some((p) => p.endsWith("hooks.md"))).toBe(true);
        expect(await files.readText(".minimalist/current-state.md")).toBe("KEEP-ME");
    });

    it("merges project skills without clobbering global installs", () => {
        const merged = mergeProjectSkills(
            [{ name: "longform-writing", description: "global", instructions: "g", path: "global" }],
            [
                { name: "longform-writing", description: "project", instructions: "p", path: "project" },
                { name: "novel-continuity", description: "proj", instructions: "c", path: "project" },
            ],
        );
        expect(merged.find((s) => s.name === "longform-writing")?.path).toBe("global");
        expect(merged.some((s) => s.name === "novel-continuity")).toBe(true);
    });

    it("openspec change documents full capability parity", () => {
        const proposal = readFileSync(path.join(root, "openspec/changes/creative-harness-parity/proposal.md"), "utf8");
        expect(proposal).toMatch(/longform-novel-pipeline/);
        expect(proposal).toMatch(/interactive-world-pipeline/);
        expect(proposal).toMatch(/clean-room|干净室|AGPL/i);
    });

    it("ranks materials with BM25 and rebuilds index on ingest", async () => {
        const { bm25Rank } = await import("../../src/features/canvas/lib/creative-harness/retrieval/bm25");
        const hits = bm25Rank("龙骑士 火息", [
            { id: "a", path: "a.md", text: "龙骑士在峡谷练习火息与骑枪。" },
            { id: "b", path: "b.md", text: "海港贸易与香料价格。" },
        ]);
        expect(hits[0]?.path).toBe("a.md");
        expect(hits[0]!.score).toBeGreaterThan(0);

        const files = createMemoryHarnessFileStore({});
        const result = await executeHarnessAction({
            actionId: "ingest_material",
            args: { title: "dragon", sourceText: "龙骑士火息训练手册", purpose: "canon", source: "explicit" },
            env: { projectId: "m", files, llm: async () => "" },
        });
        expect(result.ok).toBe(true);
        expect(await files.exists(".minimalist/materials/_index.json")).toBe(true);
    });

    it("blocks agent destructive actions without confirmation", async () => {
        const files = createMemoryHarnessFileStore({
            "chapters/chapter-01.md": "# 1\n",
        });
        const denied = await executeHarnessAction({
            actionId: "delete_latest_chapter",
            args: { source: "agent" },
            env: { projectId: "d", files, llm: async () => "" },
        });
        expect(denied.ok).toBe(false);
        expect(denied.meta?.confirmationRequired).toBe(true);

        const allowed = await executeHarnessAction({
            actionId: "delete_latest_chapter",
            args: { source: "explicit" },
            env: { projectId: "d", files, llm: async () => "" },
        });
        expect(allowed.ok).toBe(true);
    });

    it("fail-closes write_chapters when the prose itself contradicts canon", async () => {
        const files = createMemoryHarnessFileStore({
            ".minimalist/project.json": JSON.stringify({ kind: "novel", title: "T" }),
            ".minimalist/outline.md": "# o",
            ".minimalist/writing-rules.md": "# r",
            ".minimalist/current-state.md": "# state\nloc: A",
            ".minimalist/hooks.md": "# hooks\n",
            ".minimalist/chapter-summaries.md": "",
            ".minimalist/volumes/volume-01.md": "# v1",
        });
        const result = await executeHarnessAction({
            actionId: "write_chapters",
            args: { count: 1, source: "explicit" },
            env: {
                projectId: "val",
                files,
                llm: async ({ system }) => {
                    if (system.includes("Planner") || system.includes("规划代理")) {
                        return JSON.stringify({ title: "开端", intent: "出发", beats: ["上路"], pov: "主角" });
                    }
                    if (system.includes("Composer") || system.includes("编排代理")) {
                        return JSON.stringify({ packageMd: "pkg", selected: [], dropped: [] });
                    }
                    if (system.includes("Writer") || system.includes("写作代理")) return "# 开端\n\n他走了。";
                    if (system.includes("Settler") || system.includes("结算代理")) {
                        return JSON.stringify({
                            summaryLine: "- 第1章",
                            currentStateMd: "# state\nloc: B",
                            hooksMd: "# hooks\n",
                            observations: [],
                        });
                    }
                    if (system.includes("Auditor") || system.includes("审稿代理")) {
                        return JSON.stringify({ observations: [] });
                    }
                    // Settlement cannot fix the prose, so this is the one case that still holds.
                    return JSON.stringify({
                        ok: false,
                        issues: ["第3章已确认死亡的角色在正文复活"],
                        contradictions: [],
                        proseContradictions: ["第3章已确认死亡的角色在正文复活"],
                        reconciliationRequired: true,
                    });
                },
            },
        });
        expect(result.ok).toBe(false);
        expect(result.meta?.reconciliationRequired).toBe(true);
        expect(await files.exists("chapters/chapter-01.md")).toBe(false);
        expect(await files.exists(".minimalist/runtime/chapter-01.hold.md")).toBe(true);
        expect(await files.readText(".minimalist/reviews/chapter-01.hold.md")).toContain("正文与正史冲突");
    });

    it("flags the ledger for review when unclassified blocks survive the repair rounds", async () => {
        const files = createMemoryHarnessFileStore({ ...WRITE_FIXTURE });
        let settlerCalls = 0;
        const result = await executeHarnessAction({
            actionId: "write_chapters",
            args: { count: 1, source: "explicit" },
            env: {
                projectId: "unclassified",
                files,
                llm: crewStub({
                    validator: () => JSON.stringify({ ok: false, issues: ["状态与正文冲突"], reconciliationRequired: true }),
                    adjudicate: () => JSON.stringify({ nonsense: true }),
                    repairSettle: () => {
                        settlerCalls += 1;
                        return JSON.stringify({ summaryLine: "- 第1章", currentStateMd: "# state\nloc: B", hooksMd: "# hooks\n", observations: [] });
                    },
                }),
            },
        });
        // Nobody separated prose from ledger: two repair rounds, then commit and flag instead of holding.
        expect(result.ok).toBe(true);
        expect(settlerCalls).toBe(2);
        expect(await files.exists("chapters/chapter-01.md")).toBe(true);
        expect(result.meta?.ledgerNeedsReview).toBe(true);
        expect(JSON.stringify(result.meta?.ledgerIssues)).toContain("状态与正文冲突");
        expect((result.observations || []).join(" ")).toContain("待人工核对");
    });

    const WRITE_FIXTURE = {
        ".minimalist/project.json": JSON.stringify({ kind: "novel", title: "T" }),
        ".minimalist/outline.md": "# o",
        ".minimalist/writing-rules.md": "# r",
        ".minimalist/current-state.md": "# state\nloc: A",
        ".minimalist/hooks.md": "# hooks\n",
        ".minimalist/chapter-summaries.md": "",
        ".minimalist/volumes/volume-01.md": "# v1",
    };

    it("write_chapters gives the validator the excerpt the settler settled against", async () => {
        const files = createMemoryHarnessFileStore({ ...WRITE_FIXTURE });
        let validatorInputChars = 0;
        const result = await executeHarnessAction({
            actionId: "write_chapters",
            args: { count: 1, source: "explicit" },
            env: {
                projectId: "vlimit",
                files,
                llm: async ({ system, user }) => {
                    if (system.includes("Planner") || system.includes("规划代理")) {
                        return JSON.stringify({ title: "开端", intent: "出发", beats: ["上路"], pov: "主角" });
                    }
                    if (system.includes("Composer") || system.includes("编排代理")) {
                        return JSON.stringify({ packageMd: "pkg", selected: [], dropped: [] });
                    }
                    if (system.includes("Writer") || system.includes("写作代理")) {
                        return `# 开端\n\n${"他走过城门，风从荒原吹来。".repeat(400)}`;
                    }
                    if (system.includes("Settler") || system.includes("结算代理")) {
                        return JSON.stringify({ summaryLine: "- 第1章", currentStateMd: "# state\nloc: B", hooksMd: "# hooks\n", observations: [] });
                    }
                    if (system.includes("Auditor") || system.includes("审稿代理")) {
                        return JSON.stringify({ observations: [] });
                    }
                    if (system.includes("Validator") || system.includes("校验代理")) validatorInputChars = user.length;
                    return JSON.stringify({ ok: true, issues: [], reconciliationRequired: false });
                },
            },
        });
        expect(result.ok).toBe(true);
        // The chapter body alone is >5000 chars; the old 2500-char excerpt could not reach its end.
        expect(validatorInputChars).toBeGreaterThan(4000);
    });

    it("write_chapters commits when the validator cannot cover the excerpt but finds no contradiction", async () => {
        const files = createMemoryHarnessFileStore({ ...WRITE_FIXTURE });
        const result = await executeHarnessAction({
            actionId: "write_chapters",
            args: { count: 1, source: "explicit" },
            env: {
                projectId: "val2",
                files,
                llm: async ({ system }) => {
                    if (system.includes("Planner") || system.includes("规划代理")) {
                        return JSON.stringify({ title: "开端", intent: "出发", beats: ["上路"], pov: "主角" });
                    }
                    if (system.includes("Composer") || system.includes("编排代理")) {
                        return JSON.stringify({ packageMd: "pkg", selected: [], dropped: [] });
                    }
                    if (system.includes("Writer") || system.includes("写作代理")) return "# 开端\n\n他走了。";
                    if (system.includes("Settler") || system.includes("结算代理")) {
                        return JSON.stringify({ summaryLine: "- 第1章", currentStateMd: "# state\nloc: B", hooksMd: "# hooks\n", observations: [] });
                    }
                    if (system.includes("Auditor") || system.includes("审稿代理")) {
                        return JSON.stringify({ observations: [] });
                    }
                    return JSON.stringify({
                        ok: true,
                        issues: ["正文摘录未覆盖结尾，无法核实第二波兽潮"],
                        reconciliationRequired: false,
                        insufficientExcerpt: true,
                    });
                },
            },
        });
        expect(result.ok).toBe(true);
        expect(await files.exists("chapters/chapter-01.md")).toBe(true);
        expect((result.observations || []).join(" ")).toContain("局部核实");
    });

    it("write_chapters keeps the chapter when the settler invents a hook id", async () => {
        const emptyPool = "# 伏笔池\n\n| id | 内容 | 埋设章 | 状态 |\n| --- | --- | --- | --- |\n";
        const files = createMemoryHarnessFileStore({ ...WRITE_FIXTURE, ".minimalist/hooks.md": emptyPool });
        const result = await executeHarnessAction({
            actionId: "write_chapters",
            args: { count: 1, source: "explicit" },
            env: {
                projectId: "ghost",
                files,
                llm: async ({ system }) => {
                    if (system.includes("Planner") || system.includes("规划代理")) {
                        return JSON.stringify({ title: "开端", intent: "出发", beats: ["上路"], pov: "主角" });
                    }
                    if (system.includes("Composer") || system.includes("编排代理")) {
                        return JSON.stringify({ packageMd: "pkg", selected: [], dropped: [] });
                    }
                    if (system.includes("Writer") || system.includes("写作代理")) return "# 开端\n\n他走了。";
                    if (system.includes("Settler") || system.includes("结算代理")) {
                        return JSON.stringify({
                            summaryLine: "- 第1章",
                            currentStateMd: "# state\nloc: B",
                            hooksMd: emptyPool,
                            observations: [],
                            hookOps: { mention: ["H001"], resolve: [], defer: [], add: [] },
                        });
                    }
                    if (system.includes("Auditor") || system.includes("审稿代理")) {
                        return JSON.stringify({ observations: [] });
                    }
                    return JSON.stringify({ ok: true, issues: [], reconciliationRequired: false });
                },
            },
        });
        expect(result.ok).toBe(true);
        expect(await files.readText("chapters/chapter-01.md")).toContain("他走了");
        expect(await files.readText(".minimalist/hooks.md")).not.toContain("H001");
        expect((result.observations || []).join(" ")).toContain("mention H001: unknown id");
    });

    it("write_chapters rebuilds a malformed settler hooks table instead of adopting it verbatim", async () => {
        const files = createMemoryHarnessFileStore({ ...WRITE_FIXTURE, ".minimalist/hooks.md": "| h1 | 旧咒 | 1 | open |\n" });
        const result = await executeHarnessAction({
            actionId: "write_chapters",
            args: { count: 1, source: "explicit" },
            env: {
                projectId: "badhooks",
                files,
                llm: async ({ system }) => {
                    if (system.includes("Planner") || system.includes("规划代理")) {
                        return JSON.stringify({ title: "开端", intent: "出发", beats: ["上路"], pov: "主角" });
                    }
                    if (system.includes("Composer") || system.includes("编排代理")) {
                        return JSON.stringify({ packageMd: "pkg", selected: [], dropped: [] });
                    }
                    if (system.includes("Writer") || system.includes("写作代理")) return "# 开端\n\n他走了。";
                    if (system.includes("Settler") || system.includes("结算代理")) {
                        return JSON.stringify({
                            summaryLine: "- 第1章",
                            currentStateMd: "# state\nloc: B",
                            hooksMd: "| h1 | 旧咒 | 1 | open |\n| h1 | 重复 | 2 | open |\n",
                            observations: [],
                        });
                    }
                    if (system.includes("Auditor") || system.includes("审稿代理")) {
                        return JSON.stringify({ observations: [] });
                    }
                    return JSON.stringify({ ok: true, issues: [], reconciliationRequired: false });
                },
            },
        });
        expect(result.ok).toBe(true);
        const rebuilt = await files.readText(".minimalist/hooks.md");
        expect(rebuilt).toContain("旧咒");
        expect(rebuilt).not.toContain("重复");
        expect((result.observations || []).join(" ")).toContain("格式问题");
    });

    it("normalizes and validates interactive story graphs", async () => {
        const { normalizeStoryGraph, validateStoryGraph } = await import(
            "../../src/features/canvas/lib/creative-harness/story-graph"
        );
        const graph = normalizeStoryGraph({
            nodes: [
                { id: "a", title: "A", body: "start" },
                { id: "b", title: "B", body: "end" },
            ],
            edges: [{ from: "a", to: "b", label: "go" }],
            startId: "a",
        });
        expect(validateStoryGraph(graph).ok).toBe(true);
        expect(validateStoryGraph({ ...graph, edges: [] }).issues.some((i) => i.includes("unreachable"))).toBe(true);
    });

    it("reduces play turns with inventory and history", async () => {
        const { emptyPlayWorld, reducePlayStep } = await import("../../src/features/canvas/lib/creative-harness/play-state");
        const stepped = reducePlayStep(emptyPlayWorld("酒馆"), "拿起钥匙", {
            narration: "你摸到一把铜钥匙。",
            options: ["开门", "询问店主"],
            inventoryAdd: ["铜钥匙"],
            flagOps: { hasKey: true },
        });
        expect(stepped.worldState.turn).toBe(1);
        expect(stepped.worldState.inventory).toContain("铜钥匙");
        expect(stepped.worldState.flags.hasKey).toBe(true);
        expect(stepped.worldState.history).toHaveLength(1);
    });

    it("builds a real EPUB zip with mimetype, NCX, and chapter xhtml", async () => {
        const { buildEpubPackage } = await import("../../src/features/canvas/lib/creative-harness/export/epub");
        const { unzipSync, strFromU8 } = await import("fflate");
        const bytes = buildEpubPackage({
            title: "测试书",
            chapters: [
                { id: "c1", title: "第一章", bodyMarkdown: "# 第一章\n\n他走出了城门。" },
                { id: "c2", title: "第二章", bodyMarkdown: "# 第二章\n\n雨开始下了。" },
            ],
        });
        expect(bytes.byteLength).toBeGreaterThan(100);
        const files = unzipSync(bytes);
        expect(strFromU8(files.mimetype)).toBe("application/epub+zip");
        expect(files["META-INF/container.xml"]).toBeTruthy();
        expect(files["OEBPS/content.opf"]).toBeTruthy();
        expect(files["OEBPS/toc.ncx"]).toBeTruthy();
        expect(files["OEBPS/chapters/chap-001.xhtml"]).toBeTruthy();
        const opf = strFromU8(files["OEBPS/content.opf"]);
        expect(opf).toContain('media-type="application/x-dtbncx+xml"');
        expect(opf).toContain('spine toc="ncx"');
        const ncx = strFromU8(files["OEBPS/toc.ncx"]);
        expect(ncx).toContain("<ncx");
        expect(ncx).toContain("第一章");
        expect(ncx).toContain("chap-001.xhtml");
        const opfId = opf.match(/urn:uuid:([a-f0-9-]+)/i)?.[1];
        const ncxId = ncx.match(/urn:uuid:([a-f0-9-]+)/i)?.[1];
        expect(opfId).toBeTruthy();
        expect(ncxId).toBe(opfId);
    });

    it("preserves pause when user pauses after tick marks running", async () => {
        // Incomplete foundation → writeChapters fails closed without LLM.
        const files = createMemoryHarnessFileStore({
            ".minimalist/project.json": JSON.stringify({ kind: "novel", title: "T" }),
        });
        const { buildScheduleJob, writeScheduleJob, tickScheduleDaemon, pauseScheduleDaemon } =
            await import("../../src/features/canvas/lib/creative-harness/schedule-daemon");
        const job = buildScheduleJob({ count: 2, intervalMs: 0, maxRetries: 1 });
        await writeScheduleJob(files, job);

        const originalWrite = files.writeText.bind(files);
        let pausedMidFlight = false;
        files.writeText = async (path, content) => {
            await originalWrite(path, content);
            if (!pausedMidFlight && path.includes("schedule-daemon") && content.includes('"running"')) {
                pausedMidFlight = true;
                await pauseScheduleDaemon(files, "pause-race");
            }
        };

        const ticked = await tickScheduleDaemon({
            projectId: "pause-race",
            files,
            llm: async () => "",
        } as never);
        expect(pausedMidFlight).toBe(true);
        expect(ticked.job.status).toBe("paused");
    });

    it("uses local calendar dayKey (not UTC)", async () => {
        const { dayKey } = await import("../../src/features/canvas/lib/creative-harness/schedule-daemon");
        const local = new Date(2024, 0, 2, 1, 0, 0); // Jan 2 local
        expect(dayKey(local)).toBe("2024-01-02");
    });

    it("bind_reference_novel persists provenance and ingests material purpose", async () => {
        const files = createMemoryHarnessFileStore({
            ".minimalist/project.json": JSON.stringify({ kind: "novel", title: "T" }),
            ".minimalist/outline.md": "# o",
            ".minimalist/writing-rules.md": "# r",
            ".minimalist/current-state.md": "# state",
            ".minimalist/hooks.md": "# hooks",
            ".minimalist/chapter-summaries.md": "",
        });
        const result = await executeHarnessAction({
            actionId: "bind_reference_novel",
            args: {
                purpose: "material",
                title: "参考书甲",
                sourceText: "第一章\n\n他在雨里走了很久。句式短促，口吻克制。\n\n第二章\n\n她没有回头。",
                source: "explicit",
            },
            env: { projectId: "ref", files, llm: async () => "" },
        });
        expect(result.ok).toBe(true);
        expect(result.persistedPaths.some((p) => p.includes(".minimalist/references/"))).toBe(true);
        expect(result.persistedPaths.some((p) => p.includes(".minimalist/materials/"))).toBe(true);
    });

    it("slugifies reference titles for material paths", async () => {
        const { slugifyReferenceTitle } = await import("../../src/features/canvas/lib/creative-harness/library-reference");
        expect(slugifyReferenceTitle("大奉打更人!!")).toContain("大奉打更人");
        expect(slugifyReferenceTitle("")).toBe("reference");
    });

    it("spread-samples long novels instead of only the first chapters", async () => {
        const { pickChapterIndexes } = await import("../../src/features/canvas/lib/creative-harness/library-reference");
        const picked = pickChapterIndexes(700, 16, "spread");
        expect(picked[0]).toBe(0);
        expect(picked[picked.length - 1]).toBe(699);
        expect(picked.length).toBeLessThanOrEqual(16);
        expect(picked.some((i) => i > 100 && i < 600)).toBe(true);
    });

    it("formats harness cancel errors for humans", async () => {
        const { formatHarnessError } = await import("../../src/features/canvas/lib/creative-harness/harness-errors");
        expect(formatHarnessError("action_cancelled", "zh")).toMatch(/中断/);
        expect(formatHarnessError("confirmation_required:rewrite_chapter", "zh")).toMatch(/确认/);
        expect(formatHarnessError("output_truncated: stopped at the ceiling", "zh")).toMatch(/截断/);
        expect(formatHarnessError("unknown_action: 'list_crew_models' is not a creative action", "zh")).toMatch(/不存在的创作动作/);
        expect(formatHarnessError("foundation_incomplete: outlineMd, hooksMd", "zh")).toMatch(/地基内容不完整.*outlineMd/);
        expect(formatHarnessError("invalid_json: settle output was not valid JSON", "en")).toMatch(/not valid JSON/);
        expect(formatHarnessError("held_not_found: no held chapter", "zh")).toMatch(/扣留/);
        expect(formatHarnessError("held_revalidation_blocked: still contradicts", "zh")).toMatch(/复核仍未通过/);
    });

    it("builds safe FTS MATCH queries for CJK without operator injection", async () => {
        const { buildFtsMatchQuery } = await import("../../src/features/canvas/lib/creative-harness/retrieval/bm25");
        expect(buildFtsMatchQuery("龙骑士")).toContain("龙");
        expect(buildFtsMatchQuery("龙骑士")).toContain(" OR ");
        expect(buildFtsMatchQuery('foo AND bar "baz"')).not.toMatch(/\bAND\b/);
        expect(buildFtsMatchQuery("NEAR(a,b)")).not.toContain("NEAR");
        expect(buildFtsMatchQuery("")).toBe("");
    });

    it("resolves multi-volume chapter ownership", async () => {
        const { resolveVolumeForChapter } = await import("../../src/features/canvas/lib/creative-harness/volumes");
        const volumes = [
            { index: 1, path: ".minimalist/volumes/volume-01.md", title: "上卷", body: "", chapterStart: 1, chapterEnd: 20 },
            { index: 2, path: ".minimalist/volumes/volume-02.md", title: "下卷", body: "", chapterStart: 21, chapterEnd: 40 },
        ];
        expect(resolveVolumeForChapter(volumes, 5)?.title).toBe("上卷");
        expect(resolveVolumeForChapter(volumes, 25)?.title).toBe("下卷");
    });

    it("queues overnight schedule daemon without blocking sync write", async () => {
        const files = createMemoryHarnessFileStore({
            ".minimalist/project.json": JSON.stringify({ kind: "novel", title: "T" }),
            ".minimalist/outline.md": "# o",
            ".minimalist/writing-rules.md": "# r",
            ".minimalist/current-state.md": "# state",
            ".minimalist/hooks.md": "# hooks",
            ".minimalist/chapter-summaries.md": "",
            ".minimalist/volumes/volume-01.md": "# v1",
        });
        const result = await executeHarnessAction({
            actionId: "schedule_write",
            args: { count: 5, mode: "daemon", intervalMinutes: 30, dailyCap: 3, source: "explicit" },
            env: { projectId: "sched", files, llm: async () => "" },
        });
        expect(result.ok).toBe(true);
        expect(result.meta?.mode).toBe("daemon");
        expect(await files.exists(".minimalist/harness/schedule-daemon.json")).toBe(true);
        const job = JSON.parse(await files.readText(".minimalist/harness/schedule-daemon.json")) as {
            remaining: number;
            intervalMs: number;
            dailyCap: number;
            maxRetries?: number;
            keepAlive?: boolean;
            status: string;
        };
        expect(job.remaining).toBe(5);
        expect(job.intervalMs).toBe(30 * 60_000);
        expect(job.dailyCap).toBe(3);
        expect(job.maxRetries).toBe(3);
        expect(job.keepAlive).toBe(true);
        expect(job.status).toBe("queued");
    });

    it("auto-retries failed schedule ticks with backoff then marks failed", async () => {
        // Incomplete foundation → writeChapters fails closed without LLM.
        const files = createMemoryHarnessFileStore({
            ".minimalist/project.json": JSON.stringify({ kind: "novel", title: "T" }),
        });
        const {
            buildScheduleJob,
            writeScheduleJob,
            tickScheduleDaemon,
            pauseScheduleDaemon,
            resumeScheduleDaemon,
            stopScheduleDaemonLoop,
        } = await import("../../src/features/canvas/lib/creative-harness/schedule-daemon");
        const job = buildScheduleJob({ count: 2, intervalMs: 1000, maxRetries: 2 });
        await writeScheduleJob(files, job);

        const env = { projectId: "retry", files, llm: async () => "" };

        const t1 = await tickScheduleDaemon(env as never);
        expect(t1.job.retryCount).toBe(1);
        expect(t1.job.status).toBe("queued");
        expect(t1.waited).toBe(true);
        expect(t1.job.lastError).toMatch(/Foundation|not ready/i);

        await writeScheduleJob(files, { ...t1.job, nextAt: new Date(0).toISOString() });
        const t2 = await tickScheduleDaemon(env as never);
        expect(t2.job.retryCount).toBe(2);
        expect(t2.job.status).toBe("queued");

        await writeScheduleJob(files, { ...t2.job, nextAt: new Date(0).toISOString() });
        const t3 = await tickScheduleDaemon(env as never);
        expect(t3.job.retryCount).toBe(3);
        expect(t3.job.status).toBe("failed");

        const paused = await pauseScheduleDaemon(files, "retry");
        expect(paused?.status).toBe("paused");
        const resumed = await resumeScheduleDaemon(files, "retry");
        expect(resumed?.status).toBe("queued");
        stopScheduleDaemonLoop("retry", true);
    });

    it("rebuilds FTS5 materials index when sql.js is available", async () => {
        const files = createMemoryHarnessFileStore({
            ".minimalist/materials/dragon.md": "---\npurpose: canon\n---\n\n龙骑士火息训练\n",
        });
        const result = await executeHarnessAction({
            actionId: "ingest_material",
            args: { title: "harbor", sourceText: "海港香料贸易", purpose: "lore", source: "explicit" },
            env: { projectId: "fts", files, llm: async () => "" },
        });
        expect(result.ok).toBe(true);
        const retrieved = await executeHarnessAction({
            actionId: "retrieve_material",
            args: { query: "龙骑士", source: "explicit" },
            env: { projectId: "fts", files, llm: async () => "" },
        });
        expect(retrieved.ok).toBe(true);
        expect(retrieved.meta?.engine === "fts5" || retrieved.meta?.engine === "bm25").toBe(true);
        const hits = retrieved.meta?.hits as Array<{ path: string }> | undefined;
        expect(hits?.some((h) => h.path.includes("dragon"))).toBe(true);
    });

    it("stages rewrite workspace then commits atomically", async () => {
        const { stageRewriteWorkspace, commitRewriteWorkspace, buildUnifiedDiff, buildLengthBill } = await import(
            "../../src/features/canvas/lib/creative-harness"
        );
        const bill = buildLengthBill(1000, 2000);
        expect(bill.inHardRange).toBe(false);
        expect(bill.note).toMatch(/未截断/);
        expect(buildUnifiedDiff("a\nb", "a\nc").includes("-b")).toBe(true);

        const files = createMemoryHarnessFileStore({
            "chapters/chapter-01.md": "# 一\n\n旧稿\n",
        });
        const staged = await stageRewriteWorkspace(files, {
            chapterNumber: 1,
            nextBody: "# 一\n\n新稿\n",
            mode: "rework",
        });
        expect(staged.paths.some((p) => p.includes(".workspace.md"))).toBe(true);
        expect(await files.readText("chapters/chapter-01.md")).toContain("旧稿");
        const committed = await commitRewriteWorkspace(files, 1);
        expect(committed.ok).toBe(true);
        expect(await files.readText("chapters/chapter-01.md")).toContain("新稿");

        const settleFiles = createMemoryHarnessFileStore({
            "chapters/chapter-01.md": "# 一\n\n旧\n",
            ".minimalist/current-state.md": "# 状态\n",
            ".minimalist/hooks.md": "# 伏笔\n",
            ".minimalist/chapter-summaries.md": "",
            ".minimalist/runtime/chapter-01.workspace.md": "# 一\n\n新\n",
            ".minimalist/runtime/chapter-01.prev.md": "# 一\n\n旧\n",
            ".minimalist/runtime/chapter-01.workspace.json": JSON.stringify({
                version: 1,
                chapterNumber: 1,
                mode: "rework",
                stagedAt: new Date().toISOString(),
                sourcePath: "chapters/chapter-01.md",
                workspacePath: ".minimalist/runtime/chapter-01.workspace.md",
                prevPath: ".minimalist/runtime/chapter-01.prev.md",
                status: "staged",
            }),
            ".minimalist/runtime/chapter-01.diff.md": "diff\n",
        });
        const viaAction = await executeHarnessAction({
            actionId: "commit_rewrite_workspace",
            args: { chapterNumber: 1, source: "explicit" },
            env: {
                projectId: "rw",
                files: settleFiles,
                llm: async () =>
                    JSON.stringify({
                        currentStateMd: "# 状态\n新结算\n",
                        hooksMd: "# 伏笔\n",
                        summaryLine: "- 第1章结算",
                        observations: ["settled"],
                    }),
            },
        });
        expect(viaAction.ok).toBe(true);
        expect(viaAction.persistedPaths).toContain(".minimalist/current-state.md");
        expect(await settleFiles.readText(".minimalist/current-state.md")).toContain("新结算");
        expect((viaAction.observations || []).join(" ")).toMatch(/Committed|settled/i);
    });

    it("stores notify config with channel inference", async () => {
        const files = createMemoryHarnessFileStore({});
        const result = await executeHarnessAction({
            actionId: "configure_notify",
            args: {
                webhookUrl: "https://open.feishu.cn/open-apis/bot/v2/hook/test",
                source: "explicit",
            },
            env: { projectId: "n", files, llm: async () => "" },
        });
        expect(result.ok).toBe(true);
        const cfg = JSON.parse(await files.readText(".minimalist/harness/notify.json")) as { channel?: string };
        expect(cfg.channel).toBe("feishu");
    });

    it("finalizes orphan running tool cards left after refresh/quit", () => {
        const messages: AgentChatItem[] = [
            {
                id: "u1",
                role: "user",
                text: "读样章",
            },
            {
                id: "t1",
                role: "tool",
                title: "creative_execute",
                text: "",
                detail: {
                    kind: "builtin_tool",
                    name: "creative_execute",
                    status: "running",
                    subAgents: [{ runId: "r1", role: "architect", status: "running" }],
                },
            },
            {
                id: "a1",
                role: "assistant",
                text: "…",
                streamId: "stream-1",
            },
        ];
        const next = finalizeInterruptedToolMessages(messages, {
            reasonText: "会话中断",
            status: "interrupted",
        });
        expect((next[1].detail as { status?: string }).status).toBe("interrupted");
        expect(next[1].text).toBe("会话中断");
        expect(((next[1].detail as { subAgents?: Array<{ status?: string }> }).subAgents || [])[0].status).toBe("failed");
        expect(next[2].streamId).toBeUndefined();
        expect(finalizeInterruptedToolMessages(next)).toBe(next);
    });

    it("skips create_book after architect completed, but not after ensure-only scaffold", async () => {
        const stubFiles = createMemoryHarnessFileStore({});
        await ensureNovelContinuityLedger(stubFiles, "末日丧尸文");
        expect(await isCreateBookArchitectComplete(stubFiles)).toBe(false);

        const readyFiles = createMemoryHarnessFileStore({
            ".minimalist/project.json": JSON.stringify({
                kind: "novel",
                title: "末日丧尸文",
                genre: "末日",
                volumes: 1,
                foundationBuiltAt: "2026-01-01T00:00:00.000Z",
            }),
            ".minimalist/outline.md": `# 末日丧尸文\n\n## 总览\n\n主角在丧尸潮中求生。\n\n${FOUNDATION_FILLER}`,
            ".minimalist/writing-rules.md": "# 规则\n短句。\n",
            ".minimalist/current-state.md": "# 状态\n",
            ".minimalist/hooks.md": "# 伏笔\n",
            ".minimalist/volumes/volume-01.md": "# 第1卷\n",
        });
        expect(await isCreateBookArchitectComplete(readyFiles)).toBe(true);

        let llmCalls = 0;
        const skipped = await executeHarnessAction({
            actionId: "create_book",
            args: { title: "另一本", brief: "不应再建" },
            env: {
                projectId: "dup",
                files: readyFiles,
                llm: async () => {
                    llmCalls += 1;
                    return "{}";
                },
            },
        });
        expect(skipped.ok).toBe(true);
        expect(llmCalls).toBe(0);
        expect(skipped.meta?.skipped).toBe(true);
        expect((skipped.observations || []).join(" ")).toMatch(/skipped create_book/i);
        expect(await readyFiles.readText(".minimalist/outline.md")).toContain("丧尸潮");
    });

    it("isCreateBookArchitectComplete rejects a stamped but hollow foundation", async () => {
        const files = createMemoryHarnessFileStore({
            ".minimalist/project.json": JSON.stringify({
                kind: "novel",
                genre: "末日",
                volumes: 1,
                foundationBuiltAt: "2026-01-01T00:00:00.000Z",
            }),
            ".minimalist/outline.md": "# 末日丧尸文\n\n## 总览\n",
        });
        expect(await isCreateBookArchitectComplete(files)).toBe(false);
    });

    it("create_book fails closed on hollow architect output and keeps the raw payload", async () => {
        const files = createMemoryHarnessFileStore({});
        const result = await executeHarnessAction({
            actionId: "create_book",
            args: { title: "空壳书", brief: "少年冒险" },
            env: {
                projectId: "hollow",
                files,
                llm: async () =>
                    JSON.stringify({
                        outlineMd: "# 空壳书\n\n## 总览\n",
                        worldViewMd: "# 世界观\n",
                        writingRulesMd: "# 写作规则\n",
                        currentStateMd: "# 当前状态\n",
                        hooksMd: "# 伏笔池\n",
                    }),
            },
        });
        expect(result.ok).toBe(false);
        expect(result.error).toMatch(/incomplete: outlineMd, worldViewMd, writingRulesMd, currentStateMd/);
        const project = JSON.parse(await files.readText(".minimalist/project.json")) as Record<string, unknown>;
        expect(project.foundationBuiltAt).toBeUndefined();
        expect(await isCreateBookArchitectComplete(files)).toBe(false);
        const failed = await files.list(".minimalist/harness/failed");
        expect(failed.files.some((f) => f.endsWith(".hollow.json"))).toBe(true);
    });

    it("keeps raw crew output when JSON repair also fails", async () => {
        const files = createMemoryHarnessFileStore({});
        const result = await executeHarnessAction({
            actionId: "create_book",
            args: { title: "坏 JSON" },
            env: { projectId: "badjson", files, llm: async () => "这不是 JSON，只是一段话。" },
        });
        expect(result.ok).toBe(false);
        expect(result.error).toMatch(/not valid JSON/);
        const failed = await files.list(".minimalist/harness/failed");
        expect(failed.files.some((f) => f.endsWith(".raw.md"))).toBe(true);
        expect(failed.files.some((f) => f.endsWith(".repaired.md"))).toBe(true);
        expect(await files.readText(".minimalist/harness/trajectories.jsonl")).toContain("failedPaths");
    });

    it("creative_execute exposes exactly the registered actions as its enum", async () => {
        const { builtinAgentTools } = await import("../../src/features/canvas/lib/agent/builtin-agent-tools");
        const { CREATIVE_ACTION_IDS } = await import("../../src/features/canvas/lib/creative-harness/contracts");
        const tools = builtinAgentTools({ hasCanvas: true, creative: true }) as Array<{
            function: { name: string; parameters: { properties: { action: { enum?: string[] } } } };
        }>;
        const tool = tools.find((item) => item.function.name === "creative_execute");
        const enumIds = [...(tool?.function.parameters.properties.action.enum || [])].sort();
        expect(enumIds).toEqual(listRegisteredActions().map((a) => a.actionId).sort());
        expect(enumIds).toEqual([...CREATIVE_ACTION_IDS].sort());
        expect(enumIds).toEqual(expect.arrayContaining(["list_crew_models", "set_crew_models", "revalidate_held_chapter"]));
    });

    it("lists and sets crew models with role and catalog validation", async () => {
        const files = createMemoryHarnessFileStore({});
        const env = {
            projectId: "crew",
            files,
            llm: async () => "",
            modelCatalog: ["default::MiniMax-M3", "backup::deepseek-chat"],
        };
        const empty = await executeHarnessAction({ actionId: "list_crew_models", env });
        expect(empty.ok).toBe(true);
        expect(((empty.meta?.models ?? {}) as Record<string, string>).writer).toBe("");
        expect(empty.meta?.catalog).toEqual(env.modelCatalog);

        const badRole = await executeHarnessAction({
            actionId: "set_crew_models",
            args: { models: { novelist: "backup::deepseek-chat" } },
            env,
        });
        expect(badRole.ok).toBe(false);
        expect(badRole.error).toMatch(/unknown crew role: novelist/);

        const badValue = await executeHarnessAction({
            actionId: "set_crew_models",
            args: { models: { writer: "ghost::nope" } },
            env,
        });
        expect(badValue.ok).toBe(false);
        expect(badValue.error).toMatch(/unknown model value: writer=ghost::nope/);
        expect(await files.exists(".minimalist/harness/crew-models.json")).toBe(false);

        const set = await executeHarnessAction({
            actionId: "set_crew_models",
            args: { models: { writer: "backup::deepseek-chat", architect: "default::MiniMax-M3" } },
            env,
        });
        expect(set.ok).toBe(true);
        expect(set.persistedPaths).toContain(".minimalist/harness/crew-models.json");
        const saved = JSON.parse(await files.readText(".minimalist/harness/crew-models.json")) as {
            roles: Record<string, string>;
        };
        expect(saved.roles).toEqual({ writer: "backup::deepseek-chat", architect: "default::MiniMax-M3" });

        const listed = await executeHarnessAction({ actionId: "list_crew_models", env });
        expect(((listed.meta?.models ?? {}) as Record<string, string>).writer).toBe("backup::deepseek-chat");

        const reset = await executeHarnessAction({ actionId: "set_crew_models", args: { models: { writer: "" } }, env });
        expect(reset.ok).toBe(true);
        const after = JSON.parse(await files.readText(".minimalist/harness/crew-models.json")) as {
            roles: Record<string, string>;
        };
        expect(after.roles.writer).toBeUndefined();
        expect(after.roles.architect).toBe("default::MiniMax-M3");
    });

    const HELD_FIXTURE = {
        ".minimalist/project.json": JSON.stringify({ kind: "novel", title: "T" }),
        ".minimalist/outline.md": "# o",
        ".minimalist/writing-rules.md": "# r",
        ".minimalist/current-state.md": "# state\nloc: A",
        ".minimalist/hooks.md": "# hooks\n",
        ".minimalist/chapter-summaries.md": "",
        ".minimalist/volumes/volume-01.md": "# v1",
        ".minimalist/runtime/chapter-01.hold.md": "# 开端\n\n他走出了城门。\n",
        ".minimalist/reviews/chapter-01.hold.md": "# 第1章 校验未通过（未提交正史）\n\n1. 旧原因\n",
    };

    it("revalidate_held_chapter commits a held chapter once the full text clears validation", async () => {
        const files = createMemoryHarnessFileStore({ ...HELD_FIXTURE });
        let validatorSawFullBody = false;
        const result = await executeHarnessAction({
            actionId: "revalidate_held_chapter",
            env: {
                projectId: "held",
                files,
                llm: async ({ system, user }) => {
                    if (system.includes("Validator") || system.includes("校验代理")) {
                        // The original hold came from an excerpt that never reached the ending.
                        validatorSawFullBody = user.includes("他走出了城门");
                        return JSON.stringify({ ok: true, issues: ["结尾略仓促"], reconciliationRequired: false });
                    }
                    if (system.includes("Settler") || system.includes("结算代理")) {
                        return JSON.stringify({
                            summaryLine: "- 第1章 开端：走出城门",
                            currentStateMd: "# state\nloc: 城外",
                            hooksMd: "# hooks\n",
                            observations: [],
                        });
                    }
                    return "{}";
                },
            },
        });
        expect(validatorSawFullBody).toBe(true);
        expect(result.ok).toBe(true);
        expect(result.persistedPaths).toContain("chapters/chapter-01.md");
        expect(await files.readText("chapters/chapter-01.md")).toContain("他走出了城门");
        expect((await files.readText(".minimalist/runtime/chapter-01.hold.md")).startsWith("<!-- released")).toBe(true);
        expect(await files.readText(".minimalist/reviews/chapter-01.hold.md")).toContain("复核通过");
        expect(result.meta?.ledgerResynced).toBe(true);
        // resync_chapter_state rebuilt the ledger from the committed body.
        expect(await files.readText(".minimalist/current-state.md")).toContain("城外");
        expect((result.observations || []).join(" ")).toContain("结尾略仓促");
    });

    it("revalidate_held_chapter keeps holding when the validator still blocks", async () => {
        const files = createMemoryHarnessFileStore({ ...HELD_FIXTURE });
        const result = await executeHarnessAction({
            actionId: "revalidate_held_chapter",
            env: {
                projectId: "held2",
                files,
                llm: async () => JSON.stringify({ ok: false, issues: ["与旧状态冲突"], reconciliationRequired: true }),
            },
        });
        expect(result.ok).toBe(false);
        expect(result.error).toMatch(/held_revalidation_blocked/);
        expect(result.meta?.reconciliationRequired).toBe(true);
        expect(await files.exists("chapters/chapter-01.md")).toBe(false);
        expect(await files.readText(".minimalist/reviews/chapter-01.hold.md")).toContain("复核仍未通过");
        expect((await files.readText(".minimalist/runtime/chapter-01.hold.md")).startsWith("<!-- released")).toBe(false);
    });

    it("revalidate_held_chapter never commits without a validator verdict", async () => {
        const files = createMemoryHarnessFileStore({ ...HELD_FIXTURE });
        const result = await executeHarnessAction({
            actionId: "revalidate_held_chapter",
            env: { projectId: "held3", files, llm: async () => "这不是 JSON" },
        });
        expect(result.ok).toBe(false);
        expect(result.error).toMatch(/held_revalidation_blocked/);
        expect(await files.exists("chapters/chapter-01.md")).toBe(false);
    });

    it("revalidate_held_chapter reports when nothing is held", async () => {
        const files = createMemoryHarnessFileStore({ ...WRITE_FIXTURE });
        const result = await executeHarnessAction({
            actionId: "revalidate_held_chapter",
            env: { projectId: "held4", files, llm: async () => "" },
        });
        expect(result.ok).toBe(false);
        expect(result.error).toMatch(/held_not_found/);
    });

    /** Dispatch by prompt text: repair settler (its prompt also mentions 确认的矛盾) → adjudicator → validator → first settler → rest. */
    function crewStub(overrides: {
        validator?: (call: number) => string;
        adjudicate?: () => string;
        repairSettle?: () => string;
        settle?: () => string;
        revise?: () => string;
    }) {
        let validatorCalls = 0;
        return async ({ system, user }: { system: string; user: string }) => {
            if (system.includes("Reviser") || system.includes("改稿代理")) {
                return overrides.revise?.() ?? "# 开端\n\n他走了。";
            }
            if (user.includes("重新输出完整结算")) {
                return (
                    overrides.repairSettle?.() ??
                    JSON.stringify({ summaryLine: "- 第1章", currentStateMd: "# state\nloc: B\n库存: 精英狼尸×1", hooksMd: "# hooks\n", observations: [] })
                );
            }
            if (user.includes("上一轮校验列出了下面的意见")) {
                return overrides.adjudicate ? overrides.adjudicate() : JSON.stringify({ contradictions: [] });
            }
            if (system.includes("Validator") || system.includes("校验代理")) {
                validatorCalls += 1;
                return (
                    overrides.validator?.(validatorCalls) ??
                    JSON.stringify({ ok: true, issues: [], contradictions: [], reconciliationRequired: false })
                );
            }
            if (system.includes("Settler") || system.includes("结算代理")) {
                return (
                    overrides.settle?.() ??
                    JSON.stringify({ summaryLine: "- 第1章", currentStateMd: "# state\nloc: B\n库存: 三具尸体", hooksMd: "# hooks\n", observations: [] })
                );
            }
            if (system.includes("Planner") || system.includes("规划代理")) {
                return JSON.stringify({ title: "开端", intent: "出发", beats: ["上路"], pov: "主角" });
            }
            if (system.includes("Composer") || system.includes("编排代理")) {
                return JSON.stringify({ packageMd: "pkg", selected: [], dropped: [] });
            }
            if (system.includes("Writer") || system.includes("写作代理")) return "# 开端\n\n他走了。";
            if (system.includes("Auditor") || system.includes("审稿代理")) return JSON.stringify({ observations: [] });
            return "{}";
        };
    }

    it("write_chapters commits when adjudication finds no confirmed contradiction behind a block", async () => {
        const files = createMemoryHarnessFileStore({ ...WRITE_FIXTURE });
        const result = await executeHarnessAction({
            actionId: "write_chapters",
            args: { count: 1, source: "explicit" },
            env: {
                projectId: "adj",
                files,
                llm: crewStub({
                    validator: () => JSON.stringify({ ok: false, issues: ["沈雾是否在观众席正文无法核实"], reconciliationRequired: true }),
                }),
            },
        });
        expect(result.ok).toBe(true);
        expect(await files.exists("chapters/chapter-01.md")).toBe(true);
        const obs = (result.observations || []).join(" ");
        expect(obs).toContain("没有确认的矛盾");
        expect(obs).toContain("无法核实");
    });

    it("write_chapters trusts a validator that lists its contradictions itself", async () => {
        const files = createMemoryHarnessFileStore({ ...WRITE_FIXTURE });
        const result = await executeHarnessAction({
            actionId: "write_chapters",
            args: { count: 1, source: "explicit" },
            env: {
                projectId: "selfconf",
                files,
                llm: crewStub({
                    validator: () =>
                        JSON.stringify({ ok: false, issues: ["精度差异"], contradictions: [], reconciliationRequired: true }),
                    adjudicate: () => {
                        throw new Error("adjudication must be skipped when the validator supplies contradictions");
                    },
                }),
            },
        });
        expect(result.ok).toBe(true);
        expect(await files.exists("chapters/chapter-01.md")).toBe(true);
    });

    it("write_chapters re-settles the ledger from confirmed contradictions before holding", async () => {
        const files = createMemoryHarnessFileStore({ ...WRITE_FIXTURE });
        let repairCalls = 0;
        const result = await executeHarnessAction({
            actionId: "write_chapters",
            args: { count: 1, source: "explicit" },
            env: {
                projectId: "repair",
                files,
                llm: crewStub({
                    validator: (call) =>
                        call === 1
                            ? JSON.stringify({ ok: false, issues: ["库存多算两具已消耗的尸体"], reconciliationRequired: true })
                            : JSON.stringify({ ok: true, issues: [], contradictions: [], reconciliationRequired: false }),
                    adjudicate: () => JSON.stringify({ contradictions: ["新状态库存仍计三具尸体，正文已消耗两具"] }),
                    repairSettle: () => {
                        repairCalls += 1;
                        return JSON.stringify({
                            summaryLine: "- 第1章",
                            currentStateMd: "# state\nloc: B\n库存: 精英狼尸×1",
                            hooksMd: "# hooks\n",
                            observations: [],
                        });
                    },
                }),
            },
        });
        expect(result.ok).toBe(true);
        expect(repairCalls).toBe(1);
        const state = await files.readText(".minimalist/current-state.md");
        expect(state).toContain("精英狼尸×1");
        expect(state).not.toContain("三具尸体");
        expect((result.observations || []).join(" ")).toContain("重算");
    });

    it("write_chapters commits with a ledger-review flag after two repair rounds still contradict", async () => {
        const files = createMemoryHarnessFileStore({ ...WRITE_FIXTURE });
        let repairCalls = 0;
        const result = await executeHarnessAction({
            actionId: "write_chapters",
            args: { count: 1, source: "explicit" },
            env: {
                projectId: "stillbad",
                files,
                llm: crewStub({
                    validator: () =>
                        JSON.stringify({
                            ok: false,
                            issues: ["库存多算两具尸体"],
                            contradictions: ["库存多算两具尸体"],
                            proseContradictions: [],
                            reconciliationRequired: true,
                        }),
                    repairSettle: () => {
                        repairCalls += 1;
                        return JSON.stringify({
                            summaryLine: "- 第1章",
                            currentStateMd: "# state\nloc: B\n库存: 三具尸体",
                            hooksMd: "# hooks\n",
                            observations: [],
                        });
                    },
                }),
            },
        });
        // Ledger-only contradictions never hold the prose: two rounds, then commit with the last ledger and flag it.
        expect(result.ok).toBe(true);
        expect(repairCalls).toBe(2);
        expect(await files.exists("chapters/chapter-01.md")).toBe(true);
        expect(await files.exists(".minimalist/runtime/chapter-01.hold.md")).toBe(false);
        expect(result.meta?.ledgerNeedsReview).toBe(true);
        expect(JSON.stringify(result.meta?.ledgerIssues)).toContain("库存多算两具尸体");
        expect((result.observations || []).join(" ")).toContain("待人工核对");
    });

    it("write_chapters holds when prose conflicts survive the spot-fix, without a ledger repair round", async () => {
        const files = createMemoryHarnessFileStore({ ...WRITE_FIXTURE });
        let reviseCalls = 0;
        const result = await executeHarnessAction({
            actionId: "write_chapters",
            args: { count: 1, source: "explicit" },
            env: {
                projectId: "prose",
                files,
                llm: crewStub({
                    validator: () =>
                        JSON.stringify({
                            ok: false,
                            issues: ["第3章已确认死亡的角色在正文复活"],
                            contradictions: [],
                            proseContradictions: ["第3章已确认死亡的角色在正文复活"],
                            reconciliationRequired: true,
                        }),
                    revise: () => {
                        reviseCalls += 1;
                        return "# 开端\n\n他走了。";
                    },
                    repairSettle: () => {
                        throw new Error("settlement repair must not run for prose contradictions");
                    },
                }),
            },
        });
        expect(result.ok).toBe(false);
        expect(result.meta?.reconciliationRequired).toBe(true);
        expect(reviseCalls).toBe(1);
        expect(await files.exists("chapters/chapter-01.md")).toBe(false);
        const review = await files.readText(".minimalist/reviews/chapter-01.hold.md");
        expect(review).toContain("正文与正史冲突");
        expect(review).toContain("复活");
        expect(review).toContain("最小修补");
    });

    it("write_chapters spot-fixes prose conflicts before holding", async () => {
        const files = createMemoryHarnessFileStore({ ...WRITE_FIXTURE });
        const result = await executeHarnessAction({
            actionId: "write_chapters",
            args: { count: 1, source: "explicit" },
            env: {
                projectId: "prosefix",
                files,
                llm: crewStub({
                    validator: (call) =>
                        call === 1
                            ? JSON.stringify({
                                  ok: false,
                                  issues: ["期限从七日改成三日没有依据"],
                                  contradictions: [],
                                  proseContradictions: ["期限从七日改成三日没有依据"],
                                  reconciliationRequired: true,
                              })
                            : JSON.stringify({ ok: true, issues: [], contradictions: [], proseContradictions: [], reconciliationRequired: false }),
                    revise: () => "# 开端\n\n他走了。改期传票由审案席签发，三日为限。",
                }),
            },
        });
        expect(result.ok).toBe(true);
        expect(await files.readText("chapters/chapter-01.md")).toContain("改期传票由审案席签发");
        expect((result.observations || []).join(" ")).toContain("最小修补，复核通过");
    });

    it("write_chapters moves on to ledger repair once the spot-fix leaves only ledger issues", async () => {
        const files = createMemoryHarnessFileStore({ ...WRITE_FIXTURE });
        let repairCalls = 0;
        const result = await executeHarnessAction({
            actionId: "write_chapters",
            args: { count: 1, source: "explicit" },
            env: {
                projectId: "proseledger",
                files,
                llm: crewStub({
                    validator: (call) => {
                        if (call === 1) {
                            return JSON.stringify({
                                ok: false,
                                issues: ["期限改期无依据"],
                                contradictions: [],
                                proseContradictions: ["期限改期无依据"],
                                reconciliationRequired: true,
                            });
                        }
                        if (call === 2) {
                            return JSON.stringify({
                                ok: false,
                                issues: ["库存多算两具尸体"],
                                contradictions: ["库存多算两具尸体"],
                                proseContradictions: [],
                                reconciliationRequired: true,
                            });
                        }
                        return JSON.stringify({ ok: true, issues: [], contradictions: [], proseContradictions: [], reconciliationRequired: false });
                    },
                    revise: () => "# 开端\n\n他走了。改期传票由审案席签发。",
                    repairSettle: () => {
                        repairCalls += 1;
                        return JSON.stringify({ summaryLine: "- 第1章", currentStateMd: "# state\nloc: B\n库存: 精英狼尸×1", hooksMd: "# hooks\n", observations: [] });
                    },
                }),
            },
        });
        expect(result.ok).toBe(true);
        expect(repairCalls).toBe(1);
        expect(await files.readText("chapters/chapter-01.md")).toContain("改期传票由审案席签发");
        expect(await files.readText(".minimalist/current-state.md")).toContain("精英狼尸×1");
    });

    it("revalidate_held_chapter commits when adjudication clears an over-cautious block", async () => {
        const files = createMemoryHarnessFileStore({ ...HELD_FIXTURE });
        const result = await executeHarnessAction({
            actionId: "revalidate_held_chapter",
            env: {
                projectId: "heldadj",
                files,
                llm: async ({ system, user }) => {
                    if (user.includes("确认的矛盾")) return JSON.stringify({ contradictions: [] });
                    if (system.includes("Validator") || system.includes("校验代理")) {
                        return JSON.stringify({ ok: false, issues: ["沈雾位置无法核实"], reconciliationRequired: true });
                    }
                    if (system.includes("Settler") || system.includes("结算代理")) {
                        return JSON.stringify({ summaryLine: "- 第1章", currentStateMd: "# state\nloc: 城外", hooksMd: "# hooks\n", observations: [] });
                    }
                    return "{}";
                },
            },
        });
        expect(result.ok).toBe(true);
        expect(await files.exists("chapters/chapter-01.md")).toBe(true);
        expect((result.observations || []).join(" ")).toContain("没有确认的矛盾");
    });

    it("revalidate_held_chapter spot-fixes the held draft when the prose contradicts canon", async () => {
        const files = createMemoryHarnessFileStore({ ...HELD_FIXTURE });
        let validatorCalls = 0;
        const result = await executeHarnessAction({
            actionId: "revalidate_held_chapter",
            env: {
                projectId: "heldfix",
                files,
                llm: async ({ system }) => {
                    if (system.includes("Reviser") || system.includes("改稿代理")) {
                        return "# 开端\n\n他走出了城门。守卫出示了城主的通行手令。";
                    }
                    if (system.includes("Validator") || system.includes("校验代理")) {
                        validatorCalls += 1;
                        return validatorCalls === 1
                            ? JSON.stringify({
                                  ok: false,
                                  issues: ["城门已封，正文却直接走出"],
                                  contradictions: ["城门已封，正文却直接走出"],
                                  reconciliationRequired: true,
                              })
                            : JSON.stringify({ ok: true, issues: [], contradictions: [], proseContradictions: [], reconciliationRequired: false });
                    }
                    if (system.includes("Settler") || system.includes("结算代理")) {
                        return JSON.stringify({ summaryLine: "- 第1章", currentStateMd: "# state\nloc: 城外", hooksMd: "# hooks\n", observations: [] });
                    }
                    return "{}";
                },
            },
        });
        expect(result.ok).toBe(true);
        expect(validatorCalls).toBe(2);
        expect(await files.readText("chapters/chapter-01.md")).toContain("通行手令");
        expect((result.observations || []).join(" ")).toContain("最小修补，复核通过");
    });

    it("revalidate_held_chapter keeps holding without a spot-fix when spotFix=false", async () => {
        const files = createMemoryHarnessFileStore({ ...HELD_FIXTURE });
        const result = await executeHarnessAction({
            actionId: "revalidate_held_chapter",
            args: { spotFix: false },
            env: {
                projectId: "heldnofix",
                files,
                llm: async ({ system }) => {
                    if (system.includes("Reviser") || system.includes("改稿代理")) {
                        throw new Error("spot-fix must be skipped when spotFix=false");
                    }
                    if (system.includes("Validator") || system.includes("校验代理")) {
                        return JSON.stringify({ ok: false, issues: ["城门已封"], contradictions: ["城门已封，正文却直接走出"], reconciliationRequired: true });
                    }
                    return "{}";
                },
            },
        });
        expect(result.ok).toBe(false);
        expect(await files.exists("chapters/chapter-01.md")).toBe(false);
        expect(await files.readText(".minimalist/reviews/chapter-01.hold.md")).toContain("城门已封");
    });

    it("write_chapters parks the drafted chapter when settlement transport-fails", async () => {
        const files = createMemoryHarnessFileStore({ ...WRITE_FIXTURE });
        const result = await executeHarnessAction({
            actionId: "write_chapters",
            args: { count: 1, source: "explicit" },
            env: {
                projectId: "transport",
                files,
                // A reqwest transport failure from the Anthropic path on desktop.
                llm: crewStub({
                    settle: () => {
                        throw new Error("error sending request for url (https://api.minimaxi.com/anthropic/v1/messages)");
                    },
                }),
            },
        });
        expect(result.ok).toBe(false);
        expect(result.error).toMatch(/error sending request/);
        expect(await files.exists("chapters/chapter-01.md")).toBe(false);
        // The writer's draft survives as a hold instead of vanishing with the failed action.
        const hold = await files.readText(".minimalist/runtime/chapter-01.hold.md");
        expect(hold).toContain("他走了");
        expect(await files.readText(".minimalist/reviews/chapter-01.hold.md")).toContain("结算或校验中断");
        expect(JSON.stringify(result.meta?.heldPaths)).toContain("chapter-01.hold.md");
    });
});
