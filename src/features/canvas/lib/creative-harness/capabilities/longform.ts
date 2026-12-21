import { throwIfAborted } from "../abort";
import { syncPathsIntoArtifacts } from "../artifact-revisions";
import { artifactRevisionFromPaths, commitAtomicFileSet, type FileMutation } from "../atomic-commit";
import type { ActionHandler, ActionResult, HarnessEnvironment, ReviseMode } from "../contracts";
import { createCrewRun, runCrewJson, runCrewWorker, type CrewRun } from "../crew/run-worker";
import {
    ensureNovelContinuityLedger,
    isCreateBookArchitectComplete,
    isLongformFoundationReady,
} from "../ledger-ensure";
import {
    applyHookOps,
    parseHooksMarkdown,
    renderHooksMarkdown,
    validateHooksMarkdown,
    type HookOps,
} from "../hook-ledger";
import {
    buildLengthBill,
    type ChapterContextBill,
    type ChapterTraceBill,
    type ContextLayer,
    type RetrievalHitBill,
    runtimeChapterPad,
} from "../chapter-runtime";
import { countGlyphs, FOUNDATION_MIN_SUBSTANCE, HOOKS_MIN_SUBSTANCE, substanceLength } from "../length-metrics";
import { chapterPath, LONGFORM } from "../paths";
import { stageRewriteWorkspace } from "../rewrite-workspace";
import {
    planFromPlannerJson,
    resolveGovernedPlan,
    type PersistedGovernedPlan,
    type PlanChapterOutput,
} from "../persisted-governed-plan";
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
        // keep stamp fallback
    }
    return ok(actionId, paths, { ...extra, artifactRevision: revisionId || artifactRevisionFromPaths(paths) });
}

async function readOptional(env: HarnessEnvironment, path: string): Promise<string> {
    if (!(await env.files.exists(path))) return "";
    return env.files.readText(path);
}

/**
 * The validator must see at least the excerpt the settler settled against (body.slice(0, 12000)
 * in writeOneChapter). Anything narrower turns "not in my excerpt" into a false
 * reconciliation block and holds a perfectly consistent chapter.
 */
const VALIDATOR_BODY_LIMIT = 12000;
const VALIDATOR_STATE_LIMIT = 6000;
const VALIDATOR_EXCERPT_NOTE =
    "校验代理未能读完全文，以上校验意见仅为局部核实结果；未发现明确矛盾，已放行提交。";

/** Foundation documents that must carry real content; hooks are only warned about. */
const FOUNDATION_REQUIRED_FIELDS: ReadonlyArray<"outlineMd" | "worldViewMd" | "writingRulesMd" | "currentStateMd"> = [
    "outlineMd",
    "worldViewMd",
    "writingRulesMd",
    "currentStateMd",
];

/** Keep a hollow (but valid) architect payload so the author can salvage it by hand. */
async function keepHollowFoundation(env: HarnessEnvironment, parsed: Record<string, unknown>): Promise<string | undefined> {
    const path = `${LONGFORM.failedOutputDir}/create_book-${Date.now().toString(36)}.hollow.json`;
    try {
        await env.files.writeText(path, `${JSON.stringify(parsed, null, 2)}\n`);
        return path;
    } catch {
        return undefined;
    }
}

/**
 * Park a finished chapter that failed settlement or validation instead of dropping it:
 * body under runtime/, reasons under reviews/, trace updated. Nothing enters the canon.
 */
async function holdChapter(
    env: HarnessEnvironment,
    input: { chapterNumber: number; body: string; crew: CrewRun; reviewTitle: string; issues: string[] },
): Promise<string[]> {
    const pad = runtimeChapterPad(input.chapterNumber);
    const holdPath = `${LONGFORM.runtimeDir}/chapter-${pad}.hold.md`;
    const holdReview = `${LONGFORM.reviewsDir}/chapter-${pad}.hold.md`;
    const issues = input.issues.length ? input.issues : ["reconciliationRequired"];
    const holdTrace: ChapterTraceBill = {
        version: 1,
        chapterNumber: input.chapterNumber,
        at: new Date().toISOString(),
        crew: input.crew.trace,
        reconciliationRequired: true,
        observations: issues,
    };
    await commitAtomicFileSet(env.files, [
        { path: holdPath, content: `${input.body.trim()}\n` },
        {
            path: holdReview,
            content: [input.reviewTitle, "", ...issues.map((o, i) => `${i + 1}. ${o}`), ""].join("\n"),
        },
        {
            path: `${LONGFORM.runtimeDir}/chapter-${pad}.trace.json`,
            content: JSON.stringify(holdTrace, null, 2),
        },
    ]);
    return [holdPath, holdReview];
}

type ChapterSettlement = {
    summaryLine?: string;
    currentStateMd?: string;
    hooksMd?: string;
    observations?: string[];
    characterMatrixMd?: string;
    hookOps?: HookOps;
};

type ValidatorRound = {
    blocked: boolean;
    issues: string[];
    /** Confirmed contradictions when the validator listed them itself. */
    contradictions?: string[];
    /** The subset that is the prose itself conflicting with canon — settlement cannot fix those. */
    proseContradictions?: string[];
    insufficientExcerpt: boolean;
    /** false when the validator produced no parsable verdict. */
    answered: boolean;
};

type SettlementVerdict = {
    blocked: boolean;
    confirmed: string[];
    issues: string[];
    notes: string[];
    repaired: boolean;
    /** Committed with a ledger that still carries confirmed contradictions after repair rounds. */
    ledgerNeedsReview: boolean;
};

/** Ledger repair rounds before the chapter is committed with a ledger-needs-review flag. */
const MAX_SETTLEMENT_REPAIR_ROUNDS = 2;

const VALIDATOR_TASK_WRITE =
    "核实结算代理刚写的新状态：每一条断言都要能在正文或旧状态里找到依据。只有确认的矛盾才置 reconciliationRequired=true，并把它们分别列入 contradictions（新账本记错、可由结算修正）或 proseContradictions（正文本身与旧账本/正史冲突、结算修不了）；无法核实、精度差异只写入 issues，不阻断。";
const VALIDATOR_TASK_REVALIDATE = (chapterNumber: number) =>
    `复核第 ${chapterNumber} 章扣留稿。下面是正文全文；旧账本是本章提交前的状态，本章尚未结算，结算会在提交后重跑。只有当正文与旧账本明确矛盾、无法靠后续结算修正时才置 reconciliationRequired=true；可由结算修正的差异写入 issues 即可。`;

async function runValidator(
    env: HarnessEnvironment,
    crew: CrewRun,
    input: { task: string; currentState: string; hooks: string; newState: string; body: string },
): Promise<ValidatorRound> {
    const validation = await runCrewJson<{
        ok?: boolean;
        issues?: string[];
        contradictions?: string[];
        proseContradictions?: string[];
        reconciliationRequired?: boolean;
        insufficientExcerpt?: boolean;
    }>(
        env,
        crew,
        "validator",
        [
            "—— 任务 ——",
            input.task,
            "—— 旧状态 ——",
            input.currentState.slice(0, VALIDATOR_STATE_LIMIT),
            "—— 伏笔 ——",
            input.hooks.slice(0, VALIDATOR_STATE_LIMIT),
            input.newState ? "—— 新状态（结算代理刚写）——" : "",
            input.newState.slice(0, VALIDATOR_STATE_LIMIT),
            "—— 正文（用于核实）——",
            input.body.slice(0, VALIDATOR_BODY_LIMIT),
        ]
            .filter(Boolean)
            .join("\n\n"),
    );
    if (!validation) return { blocked: false, issues: [], insufficientExcerpt: false, answered: false };
    const listed = (value: unknown): string[] | undefined =>
        Array.isArray(value)
            ? value.filter((item) => typeof item === "string" && item.trim()).map((item) => String(item).trim())
            : undefined;
    return {
        blocked: Boolean(validation.reconciliationRequired) || validation.ok === false,
        issues: validation.issues || [],
        contradictions: listed(validation.contradictions),
        proseContradictions: listed(validation.proseContradictions),
        insufficientExcerpt: Boolean(validation.insufficientExcerpt),
        answered: true,
    };
}

type ContradictionClassification = {
    /** Confirmed contradictions, whatever their scope. */
    confirmed: string[];
    /** The subset where the prose itself conflicts with canon — settlement cannot fix those. */
    prose: string[];
    /** false when neither the validator nor the adjudicator separated prose from ledger. */
    classified: boolean;
};

/**
 * Validators tend to list "cannot verify" observations and still flip reconciliationRequired.
 * Ask once more, narrowly, which of their own issues are confirmed contradictions, and
 * whether each is a ledger mistake or the prose contradicting canon.
 * Returns null when the answer is unusable.
 */
async function adjudicateContradictions(
    env: HarnessEnvironment,
    crew: CrewRun,
    issues: string[],
): Promise<ContradictionClassification | null> {
    if (!issues.length) return { confirmed: [], prose: [], classified: true };
    const verdict = await runCrewJson<{ contradictions?: unknown }>(
        env,
        crew,
        "validator",
        [
            "—— 任务 ——",
            "上一轮校验列出了下面的意见。请只挑出其中【确认的矛盾】，并标注范围：ledger（新账本记错，可由结算修正）或 prose（正文本身与旧账本/正史冲突，结算修不了）。无法核实、精度差异、表述含糊，都不算确认矛盾。没有确认矛盾就输出空数组。",
            '输出 JSON：{contradictions:[{detail:string, scope:"ledger"|"prose"}]}，每条写明冲突的两方与正文证据。',
            "—— 上一轮意见 ——",
            ...issues.map((o, i) => `${i + 1}. ${o}`),
        ].join("\n\n"),
    );
    if (!verdict || !Array.isArray(verdict.contradictions)) return null;
    const confirmed: string[] = [];
    const prose: string[] = [];
    for (const item of verdict.contradictions) {
        if (typeof item === "string") {
            if (item.trim()) confirmed.push(item.trim());
            continue;
        }
        if (item && typeof item === "object") {
            const detail = (item as { detail?: unknown }).detail;
            if (typeof detail !== "string" || !detail.trim()) continue;
            confirmed.push(detail.trim());
            if ((item as { scope?: unknown }).scope === "prose") prose.push(detail.trim());
        }
    }
    return { confirmed, prose, classified: true };
}

/** Confirmed contradictions usually live in the settler's ledger rather than the prose: let it redo the books once. */
async function resettleWithCorrections(
    env: HarnessEnvironment,
    crew: CrewRun,
    input: { chapterNumber: number; currentState: string; hooks: string; body: string; corrections: string[] },
): Promise<ChapterSettlement | null> {
    return runCrewJson<ChapterSettlement>(
        env,
        crew,
        "settler",
        [
            `章号：${input.chapterNumber}`,
            "—— 旧 current-state ——",
            input.currentState,
            "—— 旧 hooks ——",
            input.hooks,
            "—— 本章正文 ——",
            input.body.slice(0, 12000),
            "—— 上一轮结算被校验代理确认的矛盾，请逐条修正后重新输出完整结算 ——",
            ...input.corrections.map((item, i) => `${i + 1}. ${item}`),
        ].join("\n\n"),
    );
}

function passVerdict(issues: string[], notes: string[], repaired = false): SettlementVerdict {
    return { blocked: false, confirmed: [], issues, notes, repaired, ledgerNeedsReview: false };
}

function classifyRound(round: ValidatorRound, adjudicated: ContradictionClassification | null): ContradictionClassification {
    if (round.contradictions) {
        const prose = round.proseContradictions || [];
        return {
            confirmed: [...round.contradictions, ...prose],
            prose,
            classified: Array.isArray(round.proseContradictions),
        };
    }
    if (adjudicated) return adjudicated;
    // Nobody separated prose from ledger: treat everything as ledger-type (the common case) but say so.
    return { confirmed: round.issues, prose: [], classified: false };
}

/** The settler's standing prompt for one chapter body; reused after a prose spot-fix. */
async function settleChapter(
    env: HarnessEnvironment,
    crew: CrewRun,
    input: { chapterNumber: number; currentState: string; hooks: string; body: string },
): Promise<ChapterSettlement | null> {
    return runCrewJson<ChapterSettlement>(
        env,
        crew,
        "settler",
        [
            `章号：${input.chapterNumber}`,
            "—— 旧 current-state ——",
            input.currentState,
            "—— 旧 hooks ——",
            input.hooks,
            "—— 本章正文 ——",
            input.body.slice(0, 12000),
        ].join("\n\n"),
    );
}

/**
 * Minimal prose repair for contradictions the prose itself carries (an unexplained deadline
 * change, muddled payment accounting). Returns null when the reviser produced nothing usable.
 */
async function spotFixProse(
    env: HarnessEnvironment,
    crew: CrewRun,
    input: { body: string; rules: string; contradictions: string[] },
): Promise<string | null> {
    const revised = await runCrewWorker(
        env,
        crew,
        "reviser",
        [
            "模式：spot-fix",
            "只做局部精确修补，尽量小改；不改变其他事件、信息与文风。",
            "校验代理确认了以下正文矛盾，请逐条用最小的改动修正（补足依据、理顺交代），除此之外不要动：",
            ...input.contradictions.map((item, i) => `${i + 1}. ${item}`),
            "",
            input.rules.trim() ? `—— 写作规则（遵守）——\n${input.rules.slice(0, 2000)}\n` : "",
            input.body.slice(0, 16000),
        ]
            .filter(Boolean)
            .join("\n"),
    );
    const trimmed = revised.trim();
    // Guard against a reviser that answered with JSON, shredded the chapter, or changed nothing.
    if (
        !trimmed ||
        trimmed === input.body.trim() ||
        trimmed.startsWith("{") ||
        trimmed.length < Math.min(80, input.body.length * 0.5)
    ) {
        return null;
    }
    return trimmed;
}

/**
 * validate → adjudicate → prose spot-fix → re-settle → validate → (ledger repair → validate)×N → hold or pass.
 * Only prose that contradicts canon holds the chapter, and only after one minimal spot-fix.
 * Ledger contradictions get up to MAX_SETTLEMENT_REPAIR_ROUNDS repair rounds; if they survive,
 * the chapter is still committed with the repaired ledger and flagged for review — the prose
 * is the product, the books can be fixed afterwards.
 */
async function validateAndRepairSettlement(
    env: HarnessEnvironment,
    crew: CrewRun,
    input: {
        chapterNumber: number;
        currentState: string;
        hooks: string;
        rules: string;
        body: string;
        settle: ChapterSettlement;
    },
): Promise<{ verdict: SettlementVerdict; settle: ChapterSettlement; body: string }> {
    const { currentState, hooks, chapterNumber } = input;
    let body = input.body;
    let settle = input.settle;
    const validate = () =>
        runValidator(env, crew, {
            task: VALIDATOR_TASK_WRITE,
            currentState,
            hooks,
            newState: settle.currentStateMd || "",
            body,
        });
    const classify = async (r: ValidatorRound) =>
        classifyRound(r, r.contradictions ? null : await adjudicateContradictions(env, crew, r.issues));

    let round = await validate();
    if (!round.answered) return { body, settle, verdict: passVerdict([], ["校验代理未返回有效结论，已按无矛盾放行。"]) };
    if (!round.blocked) {
        return { body, settle, verdict: passVerdict(round.issues, round.insufficientExcerpt ? [VALIDATOR_EXCERPT_NOTE] : []) };
    }

    let classes = await classify(round);
    const notes: string[] = [];
    if (!classes.classified) notes.push("校验代理未区分矛盾范围，按账本问题处理。");
    if (classes.confirmed.length === 0) {
        return {
            body,
            settle,
            verdict: passVerdict(round.issues, [
                ...notes,
                "校验代理标出需对账，但逐条裁决后没有确认的矛盾（均为无法核实或非冲突项），已放行提交。",
            ]),
        };
    }

    let proseFixed = false;
    if (classes.prose.length > 0) {
        const revisedBody = await spotFixProse(env, crew, { body, rules: input.rules, contradictions: classes.prose });
        if (!revisedBody) {
            notes.push("正文最小修补：改稿代理未作出可用改动，保留原稿。");
        } else {
            body = revisedBody;
            proseFixed = true;
            const resettled = await settleChapter(env, crew, { chapterNumber, currentState, hooks, body });
            if (resettled) settle = resettled;
            else notes.push("正文最小修补后结算失败，沿用原结算。");
            round = await validate();
            if (!round.answered) {
                notes.push("正文最小修补后校验代理未返回有效结论，按原矛盾处理。");
            } else if (!round.blocked) {
                return { body, settle, verdict: passVerdict(round.issues, ["正文已按校验意见最小修补，复核通过。"], true) };
            } else {
                classes = await classify(round);
                if (classes.confirmed.length === 0) {
                    return {
                        body,
                        settle,
                        verdict: passVerdict(round.issues, ["正文已按校验意见最小修补，裁决后无确认矛盾，已放行提交。", ...notes], true),
                    };
                }
            }
        }
    }

    for (let attempt = 1; attempt <= MAX_SETTLEMENT_REPAIR_ROUNDS; attempt += 1) {
        if (classes.prose.length > 0) break; // settlement cannot fix the prose
        const repairedSettle = await resettleWithCorrections(env, crew, {
            chapterNumber,
            currentState,
            hooks,
            body,
            corrections: classes.confirmed,
        });
        if (!repairedSettle) {
            notes.push(`第 ${attempt} 轮账本修复：结算代理未返回有效结算。`);
            break;
        }
        settle = repairedSettle;
        round = await validate();
        if (!round.answered) {
            notes.push(`第 ${attempt} 轮账本修复后校验代理未返回有效结论。`);
            break;
        }
        if (!round.blocked) {
            return { body, settle, verdict: passVerdict(round.issues, [`结算代理按校验意见重算 ${attempt} 轮后复核通过。`], true) };
        }
        classes = await classify(round);
        if (classes.confirmed.length === 0) {
            return {
                body,
                settle,
                verdict: passVerdict(round.issues, [`结算代理重算 ${attempt} 轮后裁决无确认矛盾，已放行提交。`, ...notes], true),
            };
        }
    }

    const repaired = settle !== input.settle;
    if (classes.prose.length > 0) {
        return {
            body,
            settle,
            verdict: {
                blocked: true,
                confirmed: classes.prose,
                issues: round.issues,
                notes: [
                    ...notes,
                    proseFixed
                        ? "正文已做一次最小修补，但仍与旧账本（正史）存在确认矛盾，章节扣留。"
                        : "正文与旧账本（正史）存在确认矛盾，结算无法修正，章节扣留。",
                ],
                repaired,
                ledgerNeedsReview: false,
            },
        };
    }

    return {
        body,
        settle,
        verdict: {
            blocked: false,
            confirmed: classes.confirmed,
            issues: round.issues,
            notes: [...notes, `账本经 ${MAX_SETTLEMENT_REPAIR_ROUNDS} 轮修复仍有确认矛盾：正文已提交，账本待人工核对。`],
            repaired,
            ledgerNeedsReview: true,
        },
    };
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

function truthyArg(value: unknown): boolean {
    if (value === true || value === 1) return true;
    if (typeof value === "string") {
        const v = value.trim().toLowerCase();
        return v === "true" || v === "1" || v === "yes" || v === "y";
    }
    return false;
}

export const createBook: ActionHandler = async (env, args) => {
    env.onStage?.("create_book", "ensure ledger");
    const title = String(args.title || args.projectName || "Untitled Novel");
    const force = truthyArg(args.force) || truthyArg(args.rebuild);
    const { created } = await ensureNovelContinuityLedger(env.files, title);

    if (!force && (await isCreateBookArchitectComplete(env.files))) {
        let existingTitle = title;
        try {
            const project = JSON.parse(await env.files.readText(LONGFORM.projectJson)) as {
                title?: string;
                bookName?: string;
                name?: string;
            };
            const fromProject = [project.title, project.bookName, project.name]
                .map((v) => (typeof v === "string" ? v.trim() : ""))
                .find(Boolean);
            if (fromProject) existingTitle = fromProject;
        } catch {
            // keep requested title
        }
        return ok("create_book", created, {
            observations: [
                `Foundation already ready for「${existingTitle}」; skipped create_book (pass force=true to rebuild).`,
            ],
            workId: "default",
            meta: { title: existingTitle, skipped: true },
        });
    }

    const genre = String(args.genre || "其他");
    let brief = String(args.brief || args.instruction || "").trim();
    const briefPath = String(args.briefPath || args.briefFile || "").trim();
    if (!brief && briefPath) {
        if (!(await env.files.exists(briefPath))) return fail("create_book", `briefPath missing: ${briefPath}`);
        brief = (await env.files.readText(briefPath)).trim();
    }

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
    if (!parsed) {
        return fail(
            "create_book",
            "invalid_json: foundation output was not valid JSON; raw output kept under .minimalist/harness/failed/",
        );
    }
    // A degraded model can return valid JSON whose fields are empty. Every field below
    // would fall back to a one-line template and create_book would still report success,
    // stamping foundationBuiltAt so run_novel_pipeline never rebuilds it.
    const hollowFields = FOUNDATION_REQUIRED_FIELDS.filter(
        (key) => substanceLength(String(parsed[key] ?? "")) < FOUNDATION_MIN_SUBSTANCE,
    );
    if (hollowFields.length) {
        const kept = await keepHollowFoundation(env, parsed as Record<string, unknown>);
        return fail("create_book", `foundation_incomplete: ${hollowFields.join(", ")}`, {
            observations: [
                `架构代理返回的内容过短（${hollowFields.join("、")}），疑似模型空输出；本次未写入地基，建议重试或更换架构工种模型。`,
                ...(kept ? [`原始输出已保留在 ${kept}。`] : []),
            ],
            meta: { hollowFields, rawKeptAt: kept },
        });
    }
    const hooksHollow = substanceLength(String(parsed.hooksMd ?? "")) < HOOKS_MIN_SUBSTANCE;

    const volumeSpecs =
        parsed.volumes?.length
            ? parsed.volumes
            : [{ index: 1, title: "第1卷", bodyMd: parsed.volume01Md || `# 第1卷\n`, chapterStart: 1, chapterEnd: 30 }];

    const mutations: FileMutation[] = [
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
                    foundationBuiltAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString(),
                },
                null,
                2,
            ),
        },
        {
            path: LONGFORM.workManifest,
            content: JSON.stringify(
                {
                    version: 2,
                    id: "default",
                    profileId: "longform-novel",
                    title,
                    status: "draft",
                    artifacts: [],
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString(),
                },
                null,
                2,
            ),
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
        observations: hooksHollow
            ? ["伏笔池为空：建议写作前用 revise_foundation 补充伏笔，否则结算代理可能自行编造伏笔编号。"]
            : [],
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
    const chapterMetas: Array<Record<string, unknown>> = [];

    for (let i = 0; i < count; i++) {
        const n = start + i;
        const one = await writeOneChapter(env, n, instruction, Number(args.words || args.targetWords) || 0);
        if (!one.ok) return { ...one, persistedPaths: [...allPaths, ...one.persistedPaths] };
        allPaths.push(...one.persistedPaths);
        observations.push(...(one.observations || []));
        crewTraces.push(one.meta?.crew);
        if (one.meta) chapterMetas.push(one.meta);
    }

    return ok("write_chapters", allPaths, {
        workId: "default",
        observations,
        meta: {
            startChapter: start,
            count,
            crew: crewTraces.flat(),
            chapters: chapterMetas,
            ledgerNeedsReview: chapterMetas.some((meta) => meta.ledgerNeedsReview === true),
            ledgerIssues: chapterMetas.flatMap((meta) => (Array.isArray(meta.ledgerIssues) ? (meta.ledgerIssues as string[]) : [])),
        },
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
    const retrievalQuery = `${instruction} ${outline.slice(0, 200)} ${activeVolume?.title || ""}`;
    const materialsPack = await retrieveRelevantMaterials(env, retrievalQuery);
    const materials = materialsPack.text;

    const plannerInputs = [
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
    ].filter(Boolean);

    const governed = await resolveGovernedPlan(env.files, chapterNumber, {
        reuseExistingIntentWhenContextMissing: true,
        externalContext: instruction,
        create: async (): Promise<PersistedGovernedPlan> => {
            const planned =
                (await runCrewJson<{
                    title?: string;
                    intent?: string;
                    beats?: string[];
                    hooksToTouch?: string[];
                    pov?: string;
                    mustKeep?: string[];
                    mustAvoid?: string[];
                    volumeIndex?: number;
                }>(env, crew, "planner", plannerInputs.join("\n\n"))) || {
                    title: `第${chapterNumber}章`,
                    intent: "",
                    beats: [],
                };
            return planFromPlannerJson(chapterNumber, planned, plannerInputs.map((line) => line.slice(0, 200)));
        },
    });

    const planObj = {
        title: governed.planner?.title || governed.intent.goal || `第${chapterNumber}章`,
        intent: governed.planner?.intent || governed.intent.goal || "",
        beats: governed.planner?.beats || [],
        hooksToTouch: governed.planner?.hooksToTouch || governed.memo.threadRefs || [],
        mustKeep: governed.planner?.mustKeep || [],
        mustAvoid: governed.planner?.mustAvoid || [],
        pov: governed.planner?.pov,
    };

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
    let body = draft.trim().startsWith("#") ? draft.trim() : `# ${title}\n\n${draft.trim()}`;

    // The draft exists from here on: a transport or parsing failure in settlement or
    // validation must park it as a hold, not throw a finished chapter away.
    try {
        return await settleAndCommitChapter(env, crew, {
            chapterNumber,
            instruction,
            targetWords,
            path,
            title,
            body,
            currentState,
            hooks,
            summaries,
            rules,
            style,
            matrix,
            canon,
            activeVolume,
            materialsPack,
            materials,
            retrievalQuery,
            governed,
            planObj,
            contextPackage,
        });
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        const heldPaths = await holdChapter(env, {
            chapterNumber,
            body,
            crew,
            reviewTitle: `# 第${chapterNumber}章 结算或校验中断（未提交正史）`,
            issues: [detail, "正文已保留；恢复后可用 revalidate_held_chapter 复核提交。"],
        });
        return fail("write_chapters", detail, {
            observations: [detail],
            meta: { chapterNumber, title, critical: true, heldPaths, crew: crew.trace },
        });
    }
}

type ChapterDraftContext = {
    chapterNumber: number;
    instruction: string;
    targetWords: number;
    path: string;
    title: string;
    body: string;
    currentState: string;
    hooks: string;
    summaries: string;
    rules: string;
    style: string;
    matrix: string;
    canon: string;
    activeVolume: ReturnType<typeof resolveVolumeForChapter>;
    materialsPack: Awaited<ReturnType<typeof retrieveRelevantMaterials>>;
    materials: string;
    retrievalQuery: string;
    governed: PlanChapterOutput;
    planObj: {
        title: string;
        intent: string;
        beats: string[];
        hooksToTouch: string[];
        mustKeep: string[];
        mustAvoid: string[];
        pov?: string;
    };
    contextPackage: string;
};

/** Everything after the draft exists: settle, validate (with prose and ledger repair), audit, commit. */
async function settleAndCommitChapter(
    env: HarnessEnvironment,
    crew: CrewRun,
    ctx: ChapterDraftContext,
): Promise<ActionResult> {
    const {
        chapterNumber,
        instruction,
        targetWords,
        path,
        title,
        body: draftBody,
        currentState,
        hooks,
        summaries,
        rules,
        style,
        matrix,
        canon,
        activeVolume,
        materialsPack,
        materials,
        retrievalQuery,
        governed,
        planObj,
        contextPackage,
    } = ctx;
    let body = draftBody;

    let settle = await settleChapter(env, crew, { chapterNumber, currentState, hooks, body });
    if (!settle) return fail("write_chapters", "invalid_json: settle output was not valid JSON");

    // Validate before anything derives from the ledger: a repair round may replace it.
    throwIfAborted(env, "write_chapters cancelled before validate");
    const { verdict, settle: settledLedger, body: settledBody } = await validateAndRepairSettlement(env, crew, {
        chapterNumber,
        currentState,
        hooks,
        rules,
        body,
        settle,
    });
    settle = settledLedger;
    body = settledBody;
    if (verdict.blocked) {
        const heldPaths = await holdChapter(env, {
            chapterNumber,
            body,
            crew,
            reviewTitle: `# 第${chapterNumber}章 正文与正史冲突（未提交正史）`,
            issues: [...verdict.confirmed, ...verdict.notes],
        });
        return fail("write_chapters", "validator blocked commit: reconciliation required", {
            observations: verdict.confirmed,
            meta: {
                chapterNumber,
                title,
                reconciliationRequired: true,
                critical: true,
                settlementRepaired: verdict.repaired,
                heldPaths,
                crew: crew.trace,
            },
        });
    }

    const summaryLine =
        settle.summaryLine?.trim() ||
        `- 第${chapterNumber}章 ${title}：${(planObj.intent || "").slice(0, 80)}`;
    const prevSummaries = await readOptional(env, LONGFORM.summaries);
    const nextSummaries = `${prevSummaries.trim()}\n${summaryLine}\n`.replace(/^\n+/, "");

    let nextHooksMd = settle.hooksMd || hooks;
    let nextHooksJson = "";
    const hookNotes: string[] = [];
    try {
        if (settle.hookOps) {
            const applied = applyHookOps(parseHooksMarkdown(hooks), settle.hookOps, chapterNumber);
            nextHooksMd = applied.markdown;
            nextHooksJson = applied.json;
            hookNotes.push(...applied.skipped.map((item) => `伏笔结算已跳过：${item}`));
        }
    } catch (error) {
        // Only reachable on an internal ledger invariant; keep the chapter like the validator path does.
        const detail = error instanceof Error ? error.message : String(error);
        const heldPaths = await holdChapter(env, {
            chapterNumber,
            body,
            crew,
            reviewTitle: `# 第${chapterNumber}章 伏笔结算未通过（未提交正史）`,
            issues: [detail],
        });
        return fail("write_chapters", detail, {
            observations: [detail],
            meta: { chapterNumber, title, reconciliationRequired: true, critical: true, heldPaths, crew: crew.trace },
        });
    }
    if (!settle.hookOps && settle.hooksMd) {
        const issues = validateHooksMarkdown(settle.hooksMd);
        if (issues.length) {
            // Keep this chapter's hook updates but strip the defects by re-rendering the parsed
            // records; only fall back to the previous ledger when nothing at all parses.
            const parsedNext = parseHooksMarkdown(settle.hooksMd);
            if (parsedNext.length === 0 && parseHooksMarkdown(hooks).length > 0) {
                nextHooksMd = hooks;
                hookNotes.push(`结算代理的伏笔表无法解析，沿用旧账本：${issues.join("；")}`);
            } else {
                nextHooksMd = renderHooksMarkdown(parsedNext);
                hookNotes.push(`结算代理的伏笔表有格式问题，已按规范重建：${issues.join("；")}`);
            }
        }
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
    const metrics = countGlyphs(body);
    const lengthBill = buildLengthBill(metrics.zhChars || metrics.glyphs, targetWords || undefined);
    const obs = [
        ...(settle.observations || []),
        ...hookNotes,
        ...(audit?.observations || []),
        ...verdict.issues,
        ...verdict.confirmed,
        ...verdict.notes,
        ...(lengthBill.note ? [lengthBill.note] : []),
    ];
    const reviewMd = [
        `# 第${chapterNumber}章 审阅观察`,
        "",
        `生成于 ${new Date().toISOString()}`,
        "",
        ...(obs.length ? obs.map((o, i) => `${i + 1}. ${o}`) : ["（无重大连续性观察）"]),
        "",
    ].join("\n");

    const layers = (
        [
            { id: "writing-rules", path: LONGFORM.writingRules, protection: "protected" as const, chars: rules.length, excerpt: rules.slice(0, 120) },
            { id: "current-state", path: LONGFORM.currentState, protection: "protected" as const, chars: currentState.length, excerpt: currentState.slice(0, 120) },
            { id: "hooks", path: LONGFORM.hooks, protection: "compressible" as const, chars: hooks.length },
            { id: "summaries", path: LONGFORM.summaries, protection: "compressible" as const, chars: summaries.length },
            { id: "volume", path: activeVolume?.path, protection: "compressible" as const, chars: (activeVolume?.body || "").length },
            { id: "style", path: LONGFORM.styleSample, protection: "compressible" as const, chars: style.length },
            { id: "character-matrix", path: LONGFORM.characterMatrix, protection: "compressible" as const, chars: matrix.length },
            { id: "canon-boundary", path: ".minimalist/canon/boundary.md", protection: "protected" as const, chars: canon.length },
            { id: "materials", protection: "retrieved" as const, chars: materials.length },
        ] satisfies ContextLayer[]
    ).filter((layer) => layer.chars > 0);

    const contextBill: ChapterContextBill = {
        version: 1,
        chapterNumber,
        title,
        at: new Date().toISOString(),
        instruction: instruction || undefined,
        targetWords: targetWords || undefined,
        plan: planObj as Record<string, unknown>,
        layers,
        retrieval: {
            query: retrievalQuery.slice(0, 500),
            engine: materialsPack.engine,
            hits: materialsPack.hits,
        },
        packageChars: contextPackage.length,
    };
    const traceBill: ChapterTraceBill = {
        version: 1,
        chapterNumber,
        at: contextBill.at,
        crew: crew.trace,
        metrics,
        length: lengthBill,
        reconciliationRequired: false,
        observations: obs,
    };

    env.onStage?.("persist", `chapter ${chapterNumber}`);
    throwIfAborted(env, "write_chapters cancelled before persist");
    const pad = runtimeChapterPad(chapterNumber);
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
            content: governed.intentMarkdown.endsWith("\n") ? governed.intentMarkdown : `${governed.intentMarkdown}\n`,
        },
        {
            path: `${LONGFORM.runtimeDir}/chapter-${pad}.plan.json`,
            content: `${JSON.stringify(
                {
                    version: 2,
                    intent: governed.intent,
                    memo: governed.memo,
                    plannerInputs: governed.plannerInputs,
                    planner: governed.planner || planObj,
                },
                null,
                2,
            )}\n`,
        },
        {
            path: `${LONGFORM.runtimeDir}/chapter-${pad}.context.json`,
            content: JSON.stringify(contextBill, null, 2),
        },
        {
            path: `${LONGFORM.runtimeDir}/chapter-${pad}.trace.json`,
            content: JSON.stringify(traceBill, null, 2),
        },
    ]);
    if (!commit.ok) return fail("write_chapters", commit.error || "atomic commit failed");

    return okSynced(env, "write_chapters", commit.written, {
        workId: "default",
        observations: obs,
        meta: {
            chapterNumber,
            title,
            plan: planObj,
            governedPlanPath: `${LONGFORM.runtimeDir}/chapter-${pad}.plan.json`,
            reusedPlan: !instruction.trim() && governed.runtimePath.endsWith(".plan.json"),
            crew: crew.trace,
            reconciliationRequired: false,
            ledgerNeedsReview: verdict.ledgerNeedsReview,
            ...(verdict.ledgerNeedsReview ? { ledgerIssues: verdict.confirmed } : {}),
            snapshot: prevSnap,
            length: lengthBill,
            contextPath: `${LONGFORM.runtimeDir}/chapter-${pad}.context.json`,
            tracePath: `${LONGFORM.runtimeDir}/chapter-${pad}.trace.json`,
        },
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

    const revisedTrim = revised.trim();
    const nextBody =
        revisedTrim.startsWith("#") || (revisedTrim.length > 80 && revisedTrim !== body.trim())
            ? revisedTrim
            : body;
    /** Studio/explicit heavy rewrites stage for Diff; agent callers still commit unless stage:true. */
    const heavy = mode === "rewrite" || mode === "rework";
    const source = String(args.source || "agent");
    const fromStudio = source === "explicit" || source === "ui";
    const stageOnly =
        args.commit !== true && (args.stage === true || (heavy && fromStudio && args.stage !== false));
    if (stageOnly) {
        try {
            const staged = await stageRewriteWorkspace(env.files, {
                chapterNumber,
                nextBody,
                mode,
                instruction: instruction || undefined,
                prevBody: body,
            });
            return ok("revise_chapter", staged.paths, {
                workId: "default",
                observations: [
                    `revise mode=${mode} staged — preview diff then commit_rewrite_workspace`,
                    `workspace ${staged.meta.workspacePath}`,
                ],
                meta: {
                    chapterNumber,
                    mode,
                    crew: crew.trace,
                    staged: true,
                    workspace: staged.meta,
                },
            });
        } catch (error) {
            return fail("revise_chapter", error instanceof Error ? error.message : String(error));
        }
    }

    const shouldResettle = mode === "rewrite" || mode === "rework";
    const mutations = [{ path, content: `${nextBody}\n` }];
    const observations: string[] = [`revise mode=${mode}`];
    try {
        const { discardRewriteWorkspace } = await import("../rewrite-workspace");
        await discardRewriteWorkspace(env.files, chapterNumber);
    } catch {
        /* no staged workspace */
    }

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
    return ok("revise_chapter", commit.written, { workId: "default", observations, meta: { chapterNumber, mode, crew: crew.trace, staged: false } });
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

/** Written over a hold file once revalidation committed it; the store has no delete. */
const HELD_RELEASED_MARKER = "<!-- released: committed after revalidation -->";

/** Newest chapter still held under runtime/, ignoring holds that were released. */
async function latestHeldChapter(env: HarnessEnvironment): Promise<number> {
    const listing = await env.files.list(LONGFORM.runtimeDir).catch(() => ({ files: [] as string[], directories: [] as string[] }));
    let latest = 0;
    for (const file of listing.files) {
        const match = file.match(/chapter-(\d+)\.hold\.md$/);
        if (!match) continue;
        const text = await env.files.readText(file).catch(() => "");
        if (text.startsWith(HELD_RELEASED_MARKER)) continue;
        latest = Math.max(latest, Number(match[1]));
    }
    return latest;
}

/**
 * Exit path for a chapter the validator held. The original run may have been blocked on
 * an excerpt that never reached the ending, so re-check the held body with the full text:
 * commit and resync the ledgers when nothing contradicts, otherwise refresh the review
 * and keep it held. Never commits without a verdict.
 */
export const revalidateHeldChapter: ActionHandler = async (env, args) => {
    const chapterNumber = Number(args.chapterNumber) || (await latestHeldChapter(env));
    if (!chapterNumber || chapterNumber < 1) {
        return fail("revalidate_held_chapter", `held_not_found: no held chapter under ${LONGFORM.runtimeDir}`);
    }
    const pad = runtimeChapterPad(chapterNumber);
    const holdPath = `${LONGFORM.runtimeDir}/chapter-${pad}.hold.md`;
    const holdReview = `${LONGFORM.reviewsDir}/chapter-${pad}.hold.md`;
    if (!(await env.files.exists(holdPath))) return fail("revalidate_held_chapter", `held_not_found: ${holdPath} does not exist`);
    const path = chapterPath(chapterNumber);
    if (await env.files.exists(path)) {
        return fail("revalidate_held_chapter", `chapter ${chapterNumber} is already committed at ${path}`);
    }
    let body = (await env.files.readText(holdPath)).trim();
    if (!body) return fail("revalidate_held_chapter", `held_not_found: ${holdPath} is empty`);

    const [currentState, hooks, rules] = await Promise.all([
        readOptional(env, LONGFORM.currentState),
        readOptional(env, LONGFORM.hooks),
        readOptional(env, LONGFORM.writingRules),
    ]);
    const crew = createCrewRun();
    env.onStage?.("validator", `revalidate chapter ${chapterNumber}`);
    const validate = () =>
        runValidator(env, crew, {
            task: VALIDATOR_TASK_REVALIDATE(chapterNumber),
            currentState,
            hooks,
            newState: "",
            body,
        });
    let round = await validate();

    const at = new Date().toISOString();
    const tracePath = `${LONGFORM.runtimeDir}/chapter-${pad}.trace.json`;
    if (!round.answered) {
        return fail("revalidate_held_chapter", `held_revalidation_blocked: validator output was not valid JSON; chapter ${chapterNumber} stays held`, {
            meta: { chapterNumber, critical: true, heldPaths: [holdPath, holdReview], crew: crew.trace },
        });
    }
    // An over-cautious block is downgraded when a narrow second pass confirms no contradiction.
    const notes: string[] = [];
    let reviewIssues = round.issues;
    let blocked = round.blocked;
    let confirmed: string[] | null = null;
    if (round.blocked) {
        // No new ledger here, so any confirmed contradiction is the prose against canon.
        const adjudicated = round.contradictions ? null : await adjudicateContradictions(env, crew, round.issues);
        confirmed = round.contradictions ?? adjudicated?.confirmed ?? null;
        if (confirmed && confirmed.length === 0) {
            blocked = false;
            notes.push("校验代理标出需对账，但逐条裁决后没有确认的矛盾（均为无法核实或非冲突项），已放行提交。");
        } else {
            reviewIssues = confirmed && confirmed.length ? confirmed : round.issues;
        }
    }
    // One minimal spot-fix before the chapter stays held; pass spotFix=false to skip it.
    if (blocked && args.spotFix !== false && confirmed && confirmed.length) {
        const revisedBody = await spotFixProse(env, crew, { body, rules, contradictions: confirmed });
        if (!revisedBody) {
            notes.push("正文最小修补：改稿代理未作出可用改动，保留原稿。");
        } else {
            body = revisedBody;
            round = await validate();
            if (!round.answered) {
                notes.push("正文最小修补后校验代理未返回有效结论，按原矛盾处理。");
            } else if (!round.blocked) {
                blocked = false;
                reviewIssues = round.issues;
                notes.push("正文已按校验意见最小修补，复核通过。");
            } else {
                const again = round.contradictions ? null : await adjudicateContradictions(env, crew, round.issues);
                confirmed = round.contradictions ?? again?.confirmed ?? null;
                if (confirmed && confirmed.length === 0) {
                    blocked = false;
                    reviewIssues = round.issues;
                    notes.push("正文已按校验意见最小修补，裁决后无确认矛盾，已放行提交。");
                } else {
                    reviewIssues = confirmed && confirmed.length ? confirmed : round.issues;
                    notes.push("正文已做一次最小修补，但仍与旧账本（正史）存在确认矛盾，继续扣留。");
                }
            }
        }
    }
    if (blocked) {
        const issues = reviewIssues.length ? reviewIssues : ["reconciliationRequired"];
        await commitAtomicFileSet(env.files, [
            {
                path: holdReview,
                content: [
                    `# 第${chapterNumber}章 复核仍未通过（未提交正史）`,
                    "",
                    `复核于 ${at}`,
                    "",
                    ...issues.map((o, i) => `${i + 1}. ${o}`),
                    ...(notes.length ? ["", ...notes.map((o) => `- ${o}`)] : []),
                    "",
                ].join("\n"),
            },
            {
                path: tracePath,
                content: JSON.stringify(
                    { version: 1, chapterNumber, at, crew: crew.trace, reconciliationRequired: true, revalidatedAt: at, observations: issues },
                    null,
                    2,
                ),
            },
        ]);
        return fail("revalidate_held_chapter", `held_revalidation_blocked: validator still requires reconciliation for chapter ${chapterNumber}`, {
            observations: issues,
            meta: { chapterNumber, reconciliationRequired: true, critical: true, heldPaths: [holdPath, holdReview], crew: crew.trace },
        });
    }

    const obs = [
        ...round.issues,
        ...(round.insufficientExcerpt ? [VALIDATOR_EXCERPT_NOTE] : []),
        ...notes,
        `第 ${chapterNumber} 章扣留稿复核通过，已提交正史。`,
    ];
    env.onStage?.("persist", `revalidated chapter ${chapterNumber}`);
    throwIfAborted(env, "revalidate_held_chapter cancelled before persist");
    const commit = await commitAtomicFileSet(env.files, [
        { path: `${LONGFORM.runtimeDir}/chapter-${pad}.prev.md`, content: `${body}\n` },
        { path, content: `${body}\n` },
        {
            path: `${LONGFORM.reviewsDir}/chapter-${pad}.md`,
            content: [`# 第${chapterNumber}章 复核观察`, "", `生成于 ${at}`, "", ...obs.map((o, i) => `${i + 1}. ${o}`), ""].join("\n"),
        },
        {
            path: tracePath,
            content: JSON.stringify(
                {
                    version: 1,
                    chapterNumber,
                    at,
                    crew: crew.trace,
                    metrics: countGlyphs(body),
                    reconciliationRequired: false,
                    revalidatedAt: at,
                    observations: obs,
                },
                null,
                2,
            ),
        },
        // Release the hold in place (no delete in the file store) so it stops reading as pending.
        { path: holdPath, content: `${HELD_RELEASED_MARKER}\n已复核通过并提交到 ${path}（${at}）。\n` },
        { path: holdReview, content: `# 第${chapterNumber}章 复核通过\n\n已提交到 ${path}（${at}）。\n` },
    ]);
    if (!commit.ok) return fail("revalidate_held_chapter", commit.error || "atomic commit failed");

    const resync = await resyncChapterState(env, { chapterNumber, source: args.source });
    const persisted = [...commit.written, ...(resync.ok ? resync.persistedPaths : [])];
    const observations = [...obs, ...(resync.observations || [])];
    if (!resync.ok) observations.push(`账本重算失败（${resync.error}）；正文已提交，请手动跑 resync_chapter_state。`);
    return okSynced(env, "revalidate_held_chapter", persisted, {
        observations,
        meta: {
            chapterNumber,
            committedPath: path,
            ledgerResynced: resync.ok,
            reconciliationRequired: false,
            crew: [...crew.trace, ...(Array.isArray(resync.meta?.crew) ? (resync.meta.crew as unknown[]) : [])],
        },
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
    const branches = (parsed?.branches || []).map((b, i) => ({
        id: String(b.id || i + 1),
        title: b.title || `分支 ${i + 1}`,
        beats: b.beats || [],
        characterDecisions: b.characterDecisions || [],
        risks: b.risks || [],
        intentFit: b.intentFit || "",
    }));
    const at = new Date().toISOString();
    const md = [
        "# 剧情推演（候选，未写入正史）",
        "",
        `生成于 ${at}`,
        "",
        ...branches.flatMap((b) => [
            `## 分支 ${b.id} · ${b.title}`,
            `- 节拍：${b.beats.join(" / ")}`,
            `- 人物决定：${b.characterDecisions.join("；")}`,
            `- 风险：${b.risks.join("；")}`,
            `- 与作者意图匹配：${b.intentFit}`,
            "",
        ]),
        "> 采用某分支时只保存本文件为参考，不会自动改大纲或正文。",
        "",
    ].join("\n");
    const path = ".minimalist/forecast/latest.md";
    const jsonPath = ".minimalist/forecast/latest.json";
    await env.files.writeText(path, md);
    await env.files.writeText(jsonPath, JSON.stringify({ version: 1, at, branches }, null, 2));
    return ok("forecast_branches", [path, jsonPath], {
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
    const path = chapterPath(n);
    // Prefer artifact parent revision when available.
    try {
        const { artifactIdForPath, adoptWorkRevision, readWorkManifest } = await import("../artifact-revisions");
        const manifest = await readWorkManifest(env.files);
        const artifact = manifest.artifacts.find((item) => item.id === artifactIdForPath(path));
        const current = artifact?.revisions.find((rev) => rev.id === artifact.currentRevisionId);
        if (current?.parentRevisionId) {
            const adopted = await adoptWorkRevision(env.files, {
                artifactId: artifact!.id,
                revisionId: current.parentRevisionId,
                expectedCurrentRevisionId: current.id,
            });
            return ok("recover_chapter", [path, ".minimalist/harness/work.json"], {
                artifactRevision: adopted.revisionId,
                observations: [`Restored chapter ${n} by adopting parent revision ${adopted.revisionId}.`],
            });
        }
    } catch {
        // fall through to .prev.md
    }
    const snap = `${LONGFORM.runtimeDir}/chapter-${String(n).padStart(2, "0")}.prev.md`;
    if (!(await env.files.exists(snap))) return fail("recover_chapter", `no snapshot ${snap}`);
    await env.files.writeText(path, await env.files.readText(snap));
    return okSynced(env, "recover_chapter", [path, snap], {
        observations: [`Restored chapter ${n} from runtime snapshot.`],
    });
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

async function retrieveRelevantMaterials(
    env: HarnessEnvironment,
    query: string,
): Promise<{ text: string; engine?: string; hits: RetrievalHitBill[] }> {
    try {
        const { searchMaterialsFts } = await import("../retrieval/fts-store");
        const { hits, engine } = await searchMaterialsFts(env.files, query, 3);
        if (!hits.length) return { text: "", engine, hits: [] };
        const bills: RetrievalHitBill[] = hits.map((item) => ({
            path: item.path,
            score: item.score,
            purpose: item.purpose,
            excerptChars: item.excerpt?.length || 0,
        }));
        const text = [
            `〔检索引擎 ${engine}〕`,
            ...hits.map((item) => `来源 ${item.path}${item.purpose ? `（${item.purpose}）` : ""}\n${item.excerpt}`),
        ].join("\n\n");
        return { text, engine, hits: bills };
    } catch {
        return { text: "", hits: [] };
    }
}
