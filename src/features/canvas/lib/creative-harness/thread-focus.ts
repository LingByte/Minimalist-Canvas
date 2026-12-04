export type CreativeThreadFocus = {
    workId?: string;
    chapterPath?: string;
    profileId?: string;
};

export function chapterNumberFromPath(path?: string): number | undefined {
    if (!path) return undefined;
    const match = path.match(/chapter-(\d+)/i);
    if (!match) return undefined;
    const n = Number(match[1]);
    return Number.isFinite(n) && n > 0 ? n : undefined;
}

export function chapterPathFromNumber(n: number): string {
    return `chapters/chapter-${String(n).padStart(2, "0")}.md`;
}

export function mergeFocusFromActionResult(
    prev: CreativeThreadFocus | undefined,
    result: { actionId?: string; workId?: string; persistedPaths?: string[]; meta?: Record<string, unknown> },
): CreativeThreadFocus {
    const next: CreativeThreadFocus = { ...prev };
    if (typeof result.workId === "string" && result.workId) next.workId = result.workId;
    const chapterNumber = Number(result.meta?.chapterNumber);
    if (Number.isFinite(chapterNumber) && chapterNumber > 0) {
        next.chapterPath = chapterPathFromNumber(chapterNumber);
    } else {
        const chapterFile = (result.persistedPaths || []).find((p) => /chapters\/chapter-\d+/i.test(p));
        if (chapterFile) next.chapterPath = chapterFile;
    }
    if (!next.workId) {
        const nested = (result.persistedPaths || []).find((path) => path.startsWith("works/"));
        if (nested) next.workId = nested.split("/").slice(0, 2).join("/");
    }
    if (result.actionId === "short_fiction_run") next.profileId = "short-fiction";
    if (result.actionId === "play_start" || result.actionId === "play_step" || result.actionId === "play_revise") {
        next.profileId = "interactive-world";
    }
    if (
        result.actionId === "create_book" ||
        result.actionId === "write_chapters" ||
        result.actionId === "run_novel_pipeline"
    ) {
        next.profileId = "longform-novel";
    }
    return next;
}

/** Fill missing production args from this thread's last target so tabs do not share a global chapter pointer. */
export function applyThreadFocusToArgs(
    actionId: string,
    args: Record<string, unknown>,
    focus?: CreativeThreadFocus,
): Record<string, unknown> {
    const next = { ...args };
    if (focus?.workId && next.workId == null) next.workId = focus.workId;
    const chapterNumber = chapterNumberFromPath(focus?.chapterPath);
    const chapterActions = new Set([
        "review_chapter",
        "revise_chapter",
        "resync_chapter_state",
        "rewrite_chapter",
        "preview_rewrite_workspace",
        "commit_rewrite_workspace",
        "discard_rewrite_workspace",
        "patch_chapter_text",
        "replace_chapter_text",
        "recover_chapter",
        "propose_author_edit_scope",
        "apply_author_edit_scopes",
    ]);
    if (chapterNumber && next.chapterNumber == null && chapterActions.has(actionId)) {
        next.chapterNumber = chapterNumber;
    }
    return next;
}

export function twoThreadsCanTargetDifferentChapters(
    a: CreativeThreadFocus,
    b: CreativeThreadFocus,
): boolean {
    return Boolean(a.chapterPath && b.chapterPath && a.chapterPath !== b.chapterPath);
}
