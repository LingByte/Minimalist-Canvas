export type * from "./contracts";
export { WORK_PROFILES, requireProfile } from "./profiles";
export { listRegisteredActions, getRegisteredAction } from "./registry";
export { executeHarnessAction } from "./runtime";
export { buildHarnessEnvironment } from "./env";
export { applySubAgentEvent, type SubAgentEvent, type SubAgentCard } from "./crew/events";
export {
    CREW_MODELS_PATH,
    loadCrewModelMapLocal,
    loadCrewModelMapFromFiles,
    persistCrewModelMap,
    saveCrewModelMapLocal,
    resolveCrewModel,
    type CrewModelMap,
} from "./crew/model-routing";
export {
    ensureNovelContinuityLedger,
    isCreateBookArchitectComplete,
    isLongformFoundationReady,
} from "./ledger-ensure";
export { createTauriHarnessFileStore, createMemoryHarnessFileStore } from "./tauri-file-store";
export { createHarnessLlm } from "./llm";
export { commitAtomicFileSet, artifactRevisionFromPaths } from "./atomic-commit";
export {
    acceptArtifactRevision,
    adoptWorkRevision,
    readWorkManifest,
    syncPathsIntoArtifacts,
    sha256Checksum,
} from "./artifact-revisions";
export {
    resolveProfileSkillActivations,
    tryResolveProfileSkillActivations,
    MissingRequiredSkillsError,
} from "./skills/activations";
export { loadPersistedPlan, savePersistedPlan, resolveGovernedPlan } from "./persisted-governed-plan";
export { applySelectionReplacements, normalizeAuthorEditScope } from "./text-range-edits";
export { LONGFORM, chapterPath } from "./paths";
export { CREW_ROSTER, isCrewRoleId, type CrewRoleId } from "./crew/roles";
export { applyHookOps, parseHooksMarkdown, validateHooksMarkdown } from "./hook-ledger";
export { bm25Rank, tokenize } from "./retrieval/bm25";
export { buildEpubPackage } from "./export/epub";
export { listVolumeDocuments, resolveVolumeForChapter, formatVolumesForPlanner } from "./volumes";
// Heavy / side-effect modules: keep as named re-exports that consumers import
// explicitly when needed. FTS (sql.js) stays off the default static graph used by
// ledger ensure / fs-store by not being imported from longform's eager path... 
// (longform still dynamic-fallback-safe via searchMaterialsFts catch → BM25).
export {
    SCHEDULE_DAEMON_PATH,
    OVERNIGHT_RELAUNCH_MARKER,
    buildScheduleJob,
    readScheduleJob,
    writeScheduleJob,
    registerScheduleDaemonEnv,
    clearScheduleDaemonEnv,
    unregisterScheduleDaemon,
    startScheduleDaemonLoop,
    stopScheduleDaemonLoop,
    tickScheduleDaemon,
    pauseScheduleDaemon,
    resumeScheduleDaemon,
    retryScheduleDaemon,
    subscribeScheduleDaemon,
    isScheduleDaemonRunning,
    syncOvernightRelaunch,
    fetchOvernightPending,
    dayKey,
    type ScheduleDaemonJob,
    type OvernightPending,
} from "./schedule-daemon";
export { buildFtsMatchQuery } from "./retrieval/bm25";
export { loadLibraryReferenceSample, slugifyReferenceTitle } from "./library-reference";
export type { ReferencePurpose } from "./capabilities/reference-ops";
export { formatHarnessError, isHarnessCancelError } from "./harness-errors";
export { pickChapterIndexes } from "./library-reference";
export { normalizeStoryGraph, validateStoryGraph } from "./story-graph";
export { normalizePlayWorld, reducePlayStep } from "./play-state";
export { actionNeedsConfirmation } from "./confirmation";
export { buildLengthBill, countGlyphs, lengthObservation } from "./length-metrics";
export {
    buildUnifiedDiff,
    rewriteWorkspacePaths,
    stageRewriteWorkspace,
    commitRewriteWorkspace,
    discardRewriteWorkspace,
    readRewriteWorkspace,
} from "./rewrite-workspace";
export { NOTIFY_CONFIG_PATH, dispatchNotify } from "./notify";
export { RESEARCH_API_CONFIG_PATH } from "./research-api";

/** Lazy FTS helpers — prefer these over static barrel imports in UI entry paths. */
export async function loadFtsStore() {
    return import("./retrieval/fts-store");
}
export {
    applyThreadFocusToArgs,
    chapterNumberFromPath,
    mergeFocusFromActionResult,
    twoThreadsCanTargetDifferentChapters,
    type CreativeThreadFocus,
} from "./thread-focus";
