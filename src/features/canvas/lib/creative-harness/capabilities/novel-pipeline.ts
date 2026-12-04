import { artifactRevisionFromPaths } from "../atomic-commit";
import type { ActionHandler, ActionResult } from "../contracts";
import { isCreateBookArchitectComplete } from "../ledger-ensure";
import { createBook, nextChapterNumber, reviewChapter, reviseChapter, writeChapters } from "./longform";

function fail(error: string, paths: string[], meta?: Record<string, unknown>): ActionResult {
    return {
        ok: false,
        capabilityId: "longform",
        actionId: "run_novel_pipeline",
        profileId: "longform-novel",
        persistedPaths: paths,
        error,
        meta,
    };
}

function truthy(value: unknown): boolean {
    if (value === true || value === 1) return true;
    if (typeof value === "string") {
        const v = value.trim().toLowerCase();
        return v === "true" || v === "1" || v === "yes" || v === "y";
    }
    return false;
}

/**
 * Chat-first longform path: ensure foundation → write N chapters → optional review/polish.
 * Reuses existing handlers; does not reinvent chapter crew.
 */
export const runNovelPipeline: ActionHandler = async (env, args) => {
    const persisted: string[] = [];
    const observations: string[] = [];
    const stages: string[] = [];
    const count = Math.max(1, Math.min(Number(args.count) || 1, 5));
    const wantReview = truthy(args.review);
    const wantPolish = truthy(args.polish);
    const instruction = String(args.instruction || args.brief || "").trim();

    env.onStage?.("run_novel_pipeline", "check foundation");
    // Path presence alone is not enough — ensure/scaffold placeholders must still run architect.
    if (!(await isCreateBookArchitectComplete(env.files))) {
        stages.push("create_book");
        env.onStage?.("run_novel_pipeline", "create_book");
        const created = await createBook(env, {
            title: args.title,
            projectName: args.projectName,
            genre: args.genre,
            brief: args.brief || args.instruction,
            instruction: args.instruction || args.brief,
            briefPath: args.briefPath,
            briefFile: args.briefFile,
            source: args.source || "agent",
        });
        persisted.push(...created.persistedPaths);
        observations.push(...(created.observations || []));
        if (!created.ok) {
            return fail(created.error || "create_book failed", [...new Set(persisted)], {
                stages,
                failedAt: "create_book",
                count,
            });
        }
        observations.push("Foundation created via create_book.");
    } else {
        stages.push("foundation_ready");
        observations.push("Foundation already ready; skipped create_book.");
    }

    stages.push("write_chapters");
    env.onStage?.("run_novel_pipeline", `write_chapters×${count}`);
    const written = await writeChapters(env, {
        count,
        instruction,
        words: args.words,
        targetWords: args.targetWords,
        chapterNumber: args.chapterNumber,
        source: args.source || "agent",
    });
    persisted.push(...written.persistedPaths);
    observations.push(...(written.observations || []));
    if (!written.ok) {
        return fail(written.error || "write_chapters failed", [...new Set(persisted)], {
            stages,
            failedAt: "write_chapters",
            count,
            writeMeta: written.meta,
        });
    }

    const startChapter = Number(written.meta?.startChapter);
    const wroteCount = Number(written.meta?.count) || count;
    let latestChapter =
        Number.isFinite(startChapter) && startChapter > 0
            ? startChapter + wroteCount - 1
            : (await nextChapterNumber(env)) - 1;
    if (!Number.isFinite(latestChapter) || latestChapter < 1) {
        latestChapter = wroteCount;
    }

    if (wantReview) {
        stages.push("review_chapter");
        env.onStage?.("run_novel_pipeline", `review_chapter ${latestChapter}`);
        const reviewed = await reviewChapter(env, {
            chapterNumber: latestChapter,
            source: args.source || "agent",
        });
        persisted.push(...reviewed.persistedPaths);
        observations.push(...(reviewed.observations || []));
        if (!reviewed.ok) {
            return fail(reviewed.error || "review_chapter failed", [...new Set(persisted)], {
                stages,
                failedAt: "review_chapter",
                chapterNumber: latestChapter,
                count: wroteCount,
            });
        }
    }

    if (wantPolish) {
        stages.push("revise_chapter");
        env.onStage?.("run_novel_pipeline", `revise_chapter polish ${latestChapter}`);
        const polished = await reviseChapter(env, {
            chapterNumber: latestChapter,
            mode: "polish",
            instruction: String(args.polishInstruction || "").trim() || undefined,
            source: args.source || "agent",
            commit: true,
        });
        persisted.push(...polished.persistedPaths);
        observations.push(...(polished.observations || []));
        if (!polished.ok) {
            return fail(polished.error || "revise_chapter failed", [...new Set(persisted)], {
                stages,
                failedAt: "revise_chapter",
                chapterNumber: latestChapter,
                count: wroteCount,
            });
        }
    }

    const paths = [...new Set(persisted)];
    return {
        ok: true,
        capabilityId: "longform",
        actionId: "run_novel_pipeline",
        profileId: "longform-novel",
        workId: "default",
        persistedPaths: paths,
        artifactRevision: artifactRevisionFromPaths(paths),
        observations,
        meta: {
            stages,
            count: wroteCount,
            chapterNumber: latestChapter,
            review: wantReview,
            polish: wantPolish,
        },
    };
};
