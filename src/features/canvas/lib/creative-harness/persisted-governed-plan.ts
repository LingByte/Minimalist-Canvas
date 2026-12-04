import type { HarnessFileStore } from "./contracts";
import { LONGFORM } from "./paths";
import { runtimeChapterPad } from "./chapter-runtime";

export type ChapterIntent = {
    chapter: number;
    goal: string;
};

export type ChapterMemo = {
    chapter: number;
    goal: string;
    body: string;
    threadRefs: string[];
};

export type PersistedGovernedPlan = {
    version: 2;
    intent: ChapterIntent;
    memo: ChapterMemo;
    plannerInputs: string[];
    /** Original planner JSON fields for exact reuse. */
    planner?: {
        title?: string;
        intent?: string;
        beats?: string[];
        hooksToTouch?: string[];
        mustKeep?: string[];
        mustAvoid?: string[];
        pov?: string;
    };
};

export type PlanChapterOutput = PersistedGovernedPlan & {
    intentMarkdown: string;
    runtimePath: string;
};

export function governedPlanPath(chapterNumber: number): string {
    return `${LONGFORM.runtimeDir}/chapter-${runtimeChapterPad(chapterNumber)}.plan.json`;
}

export function governedIntentPath(chapterNumber: number): string {
    return `${LONGFORM.runtimeDir}/chapter-${runtimeChapterPad(chapterNumber)}.intent.md`;
}

export async function loadPersistedPlan(
    files: HarnessFileStore,
    chapterNumber: number,
): Promise<PlanChapterOutput | null> {
    const runtimePath = governedPlanPath(chapterNumber);
    if (!(await files.exists(runtimePath))) return null;
    let parsed: PersistedGovernedPlan;
    try {
        parsed = JSON.parse(await files.readText(runtimePath)) as PersistedGovernedPlan;
    } catch {
        throw new Error(`Corrupt governed plan at ${runtimePath}`);
    }
    if (parsed.version !== 2 || !parsed.intent || !parsed.memo) return null;
    if (parsed.intent.chapter !== chapterNumber || parsed.memo.chapter !== chapterNumber) {
        throw new Error(`Governed plan chapter mismatch at ${runtimePath}`);
    }
    const intentPath = governedIntentPath(chapterNumber);
    const intentMarkdown = (await files.exists(intentPath))
        ? await files.readText(intentPath)
        : parsed.memo.body;
    return {
        ...parsed,
        intentMarkdown,
        runtimePath,
    };
}

export async function savePersistedPlan(
    files: HarnessFileStore,
    plan: PersistedGovernedPlan,
): Promise<{ planPath: string; intentPath: string }> {
    const planPath = governedPlanPath(plan.intent.chapter);
    const intentPath = governedIntentPath(plan.intent.chapter);
    const intentMarkdown = [
        `# 第${plan.intent.chapter}章意图`,
        "",
        plan.intent.goal || "",
        "",
        plan.memo.body || "",
        "",
        plan.memo.threadRefs.length ? `线索：${plan.memo.threadRefs.join("；")}` : "",
        "",
    ].join("\n");
    await files.writeText(planPath, `${JSON.stringify(plan, null, 2)}\n`);
    await files.writeText(intentPath, intentMarkdown);
    return { planPath, intentPath };
}

/** Reuse persisted plan only when caller opts in and no new external context is supplied. */
export async function resolveGovernedPlan(
    files: HarnessFileStore,
    chapterNumber: number,
    options: {
        reuseExistingIntentWhenContextMissing?: boolean;
        externalContext?: string;
        create: () => Promise<PersistedGovernedPlan>;
    },
): Promise<PlanChapterOutput> {
    const external = String(options.externalContext || "").trim();
    if (options.reuseExistingIntentWhenContextMissing && !external) {
        const existing = await loadPersistedPlan(files, chapterNumber);
        if (existing) return existing;
    }
    const created = await options.create();
    const saved = await savePersistedPlan(files, created);
    return {
        ...created,
        intentMarkdown: (await files.readText(saved.intentPath)) || created.memo.body,
        runtimePath: saved.planPath,
    };
}

export function planFromPlannerJson(
    chapterNumber: number,
    planObj: {
        title?: string;
        intent?: string;
        beats?: string[];
        hooksToTouch?: string[];
        mustKeep?: string[];
        mustAvoid?: string[];
        pov?: string;
    },
    plannerInputs: string[],
): PersistedGovernedPlan {
    const goal = String(planObj.intent || planObj.title || `第${chapterNumber}章`).trim();
    const body = [
        goal,
        "",
        `节拍：${(planObj.beats || []).join(" / ")}`,
        `必须保留：${(planObj.mustKeep || []).join("；")}`,
        `必须避免：${(planObj.mustAvoid || []).join("；")}`,
        planObj.pov ? `视角：${planObj.pov}` : "",
        (planObj.hooksToTouch || []).length ? `触碰伏笔：${(planObj.hooksToTouch || []).join("、")}` : "",
    ]
        .filter(Boolean)
        .join("\n");
    return {
        version: 2,
        intent: { chapter: chapterNumber, goal },
        memo: {
            chapter: chapterNumber,
            goal,
            body,
            threadRefs: planObj.hooksToTouch || [],
        },
        plannerInputs,
        planner: {
            title: planObj.title,
            intent: planObj.intent,
            beats: planObj.beats || [],
            hooksToTouch: planObj.hooksToTouch || [],
            mustKeep: planObj.mustKeep || [],
            mustAvoid: planObj.mustAvoid || [],
            pov: planObj.pov,
        },
    };
}
