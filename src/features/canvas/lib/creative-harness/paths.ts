/** Default longform source projection (compatible with existing novel scaffold). */
export const LONGFORM = {
    projectJson: ".minimalist/project.json",
    outline: ".minimalist/outline.md",
    worldView: ".minimalist/world-view.md",
    writingRules: ".minimalist/writing-rules.md",
    currentState: ".minimalist/current-state.md",
    hooks: ".minimalist/hooks.md",
    hooksJson: ".minimalist/state/hooks.json",
    characterMatrix: ".minimalist/character-matrix.md",
    summaries: ".minimalist/chapter-summaries.md",
    styleSample: ".minimalist/style-sample.md",
    authorIntent: ".minimalist/author-intent.md",
    currentFocus: ".minimalist/current-focus.md",
    runtimeDir: ".minimalist/runtime",
    materialsDir: ".minimalist/materials",
    volumesDir: ".minimalist/volumes",
    charactersDir: ".minimalist/characters",
    chaptersDir: "chapters",
    reviewsDir: ".minimalist/reviews",
    workManifest: ".minimalist/harness/work.json",
    /** Raw crew outputs kept when JSON parsing fails or a foundation comes back hollow. */
    failedOutputDir: ".minimalist/harness/failed",
} as const;

export function chapterPath(n: number): string {
    return `${LONGFORM.chaptersDir}/chapter-${String(n).padStart(2, "0")}.md`;
}

export function volumePath(n: number): string {
    return `${LONGFORM.volumesDir}/volume-${String(n).padStart(2, "0")}.md`;
}
