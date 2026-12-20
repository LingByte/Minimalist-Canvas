import {
    applyForecastToFocus,
    bookStatus,
    createBook,
    forecastBranches,
    revalidateHeldChapter,
    recoverChapter,
    resyncChapterState,
    reviewChapter,
    reviseChapter,
    writeChapters,
} from "./capabilities/longform";
import { runNovelPipeline } from "./capabilities/novel-pipeline";
import { listCrewModels, setCrewModels } from "./capabilities/crew-models";
import {
    exportManuscript,
    illustratePlay,
    importStory,
    marketResearch,
    reviseFoundation,
    spawnCrewConsult,
} from "./capabilities/extra-production";
import {
    analyticsSnapshot,
    crewRoundtable,
    detectAigc,
    scheduleWrite,
    selectForecastBranch,
    styleAnalyze,
    styleImport,
} from "./capabilities/extra-ops";
import {
    connectChoice,
    continuationImport,
    draftStructure,
    fanficCreate,
    generateCover,
    imitationCreate,
    interactiveFilmCreate,
    playStart,
    playStep,
    removeNode,
    scriptCreate,
    shortFictionRevise,
    shortFictionRun,
    spinoffCreate,
    storyboardCreate,
    translationCreate,
} from "./capabilities/other-pipelines";
import {
    commitRewriteWorkspace,
    configureNotify,
    configureResearchApi,
    coverRevise,
    deleteLatestChapter,
    discardRewriteWorkspace,
    getForecast,
    grepWorkspace,
    importCanon,
    importChapters,
    ingestMaterial,
    inspectPlay,
    inspectStoryGraph,
    inspectWork,
    listWorks,
    patchChapterText,
    playEdit,
    playRevise,
    previewRewriteWorkspace,
    refreshFanficCanon,
    renameEntity,
    replaceChapterText,
    retrieveMaterial,
    rewriteChapter,
    scriptRevise,
    setAuthorIntent,
    setCurrentFocus,
    storyboardRevise,
    translationExport,
    translationRevise,
    writeTruthFile,
} from "./capabilities/parity-ops";
import { bindReferenceNovel } from "./capabilities/reference-ops";
import {
    adoptWorkRevisionAction,
    listArtifactRevisionsAction,
    replaceWorkArtifact,
} from "./capabilities/work-artifacts";
import { applyAuthorEditScopes, proposeAuthorEditScope } from "./capabilities/scoped-edits";
import type { HarnessActionId, RegisteredAction, WorkProfileId } from "./contracts";
import { requireProfile } from "./profiles";

const ACTIONS: RegisteredAction[] = [
    { capabilityId: "longform", actionId: "create_book", profileId: "longform-novel", risk: "recoverable-write", handler: createBook },
    { capabilityId: "longform", actionId: "write_chapters", profileId: "longform-novel", risk: "recoverable-write", handler: writeChapters },
    { capabilityId: "longform", actionId: "run_novel_pipeline", profileId: "longform-novel", risk: "recoverable-write", handler: runNovelPipeline },
    { capabilityId: "longform", actionId: "review_chapter", profileId: "longform-novel", risk: "recoverable-write", handler: reviewChapter },
    { capabilityId: "longform", actionId: "revise_chapter", profileId: "longform-novel", risk: "recoverable-write", handler: reviseChapter },
    { capabilityId: "longform", actionId: "resync_chapter_state", profileId: "longform-novel", risk: "recoverable-write", handler: resyncChapterState },
    { capabilityId: "longform", actionId: "forecast_branches", profileId: "longform-novel", risk: "recoverable-write", handler: forecastBranches },
    { capabilityId: "longform", actionId: "revise_foundation", profileId: "longform-novel", risk: "recoverable-write", handler: reviseFoundation },
    { capabilityId: "longform", actionId: "import_story", profileId: "longform-novel", risk: "recoverable-write", handler: importStory },
    { capabilityId: "longform", actionId: "market_research", profileId: "longform-novel", risk: "recoverable-write", handler: marketResearch },
    { capabilityId: "longform", actionId: "export_manuscript", profileId: "longform-novel", risk: "recoverable-write", handler: exportManuscript },
    { capabilityId: "interactive-world", actionId: "illustrate_play", profileId: "interactive-world", risk: "recoverable-write", handler: illustratePlay },
    { capabilityId: "workspace", actionId: "spawn_crew_worker", profileId: "workspace-default", risk: "recoverable-write", handler: spawnCrewConsult },
    { capabilityId: "workspace", actionId: "crew_roundtable", profileId: "workspace-default", risk: "recoverable-write", handler: crewRoundtable },
    { capabilityId: "longform", actionId: "detect_aigc", profileId: "longform-novel", risk: "read", handler: detectAigc },
    { capabilityId: "longform", actionId: "style_analyze", profileId: "longform-novel", risk: "recoverable-write", handler: styleAnalyze },
    { capabilityId: "longform", actionId: "style_import", profileId: "longform-novel", risk: "recoverable-write", handler: styleImport },
    { capabilityId: "longform", actionId: "schedule_write", profileId: "longform-novel", risk: "recoverable-write", requiresConfirmation: true, handler: scheduleWrite },
    { capabilityId: "longform", actionId: "select_forecast_branch", profileId: "longform-novel", risk: "recoverable-write", handler: selectForecastBranch },
    { capabilityId: "longform", actionId: "analytics_snapshot", profileId: "longform-novel", risk: "read", handler: analyticsSnapshot },
    { capabilityId: "short-fiction", actionId: "short_fiction_run", profileId: "short-fiction", risk: "recoverable-write", handler: shortFictionRun },
    { capabilityId: "short-fiction", actionId: "short_fiction_revise", profileId: "short-fiction", risk: "recoverable-write", handler: shortFictionRevise },
    { capabilityId: "script", actionId: "script_create", profileId: "script", risk: "recoverable-write", handler: scriptCreate },
    { capabilityId: "storyboard", actionId: "storyboard_create", profileId: "storyboard", risk: "recoverable-write", handler: storyboardCreate },
    { capabilityId: "interactive-film", actionId: "interactive_film_create", profileId: "interactive-film", risk: "recoverable-write", handler: interactiveFilmCreate },
    { capabilityId: "interactive-film", actionId: "draft_structure", profileId: "interactive-film", risk: "recoverable-write", handler: draftStructure },
    { capabilityId: "interactive-film", actionId: "connect_choice", profileId: "interactive-film", risk: "recoverable-write", handler: connectChoice },
    { capabilityId: "interactive-film", actionId: "remove_node", profileId: "interactive-film", risk: "recoverable-write", requiresConfirmation: true, handler: removeNode },
    { capabilityId: "interactive-world", actionId: "play_start", profileId: "interactive-world", risk: "recoverable-write", handler: playStart },
    { capabilityId: "interactive-world", actionId: "play_step", profileId: "interactive-world", risk: "recoverable-write", handler: playStep },
    { capabilityId: "adaptation", actionId: "fanfic_create", profileId: "workspace-default", risk: "recoverable-write", handler: fanficCreate },
    { capabilityId: "adaptation", actionId: "spinoff_create", profileId: "workspace-default", risk: "recoverable-write", handler: spinoffCreate },
    { capabilityId: "adaptation", actionId: "imitation_create", profileId: "workspace-default", risk: "recoverable-write", handler: imitationCreate },
    { capabilityId: "adaptation", actionId: "continuation_import", profileId: "workspace-default", risk: "recoverable-write", handler: continuationImport },
    { capabilityId: "translation", actionId: "translation_create", profileId: "translation", risk: "recoverable-write", handler: translationCreate },
    { capabilityId: "visual", actionId: "generate_cover", profileId: "visual-asset", risk: "recoverable-write", handler: generateCover },
    { capabilityId: "visual", actionId: "cover_revise", profileId: "visual-asset", risk: "recoverable-write", handler: coverRevise },
    { capabilityId: "longform", actionId: "set_author_intent", profileId: "longform-novel", risk: "recoverable-write", handler: setAuthorIntent },
    { capabilityId: "longform", actionId: "set_current_focus", profileId: "longform-novel", risk: "recoverable-write", handler: setCurrentFocus },
    { capabilityId: "longform", actionId: "write_truth_file", profileId: "longform-novel", risk: "recoverable-write", handler: writeTruthFile },
    { capabilityId: "longform", actionId: "patch_chapter_text", profileId: "longform-novel", risk: "recoverable-write", handler: patchChapterText },
    { capabilityId: "longform", actionId: "replace_chapter_text", profileId: "longform-novel", risk: "recoverable-write", requiresConfirmation: true, handler: replaceChapterText },
    { capabilityId: "longform", actionId: "delete_latest_chapter", profileId: "longform-novel", risk: "destructive-write", requiresConfirmation: true, handler: deleteLatestChapter },
    { capabilityId: "longform", actionId: "rename_entity", profileId: "longform-novel", risk: "recoverable-write", handler: renameEntity },
    { capabilityId: "longform", actionId: "import_chapters", profileId: "longform-novel", risk: "recoverable-write", handler: importChapters },
    { capabilityId: "longform", actionId: "import_canon", profileId: "longform-novel", risk: "recoverable-write", handler: importCanon },
    { capabilityId: "longform", actionId: "refresh_fanfic_canon", profileId: "longform-novel", risk: "recoverable-write", handler: refreshFanficCanon },
    { capabilityId: "longform", actionId: "rewrite_chapter", profileId: "longform-novel", risk: "recoverable-write", requiresConfirmation: true, handler: rewriteChapter },
    { capabilityId: "longform", actionId: "commit_rewrite_workspace", profileId: "longform-novel", risk: "recoverable-write", requiresConfirmation: true, handler: commitRewriteWorkspace },
    { capabilityId: "longform", actionId: "discard_rewrite_workspace", profileId: "longform-novel", risk: "recoverable-write", handler: discardRewriteWorkspace },
    { capabilityId: "longform", actionId: "preview_rewrite_workspace", profileId: "longform-novel", risk: "read", handler: previewRewriteWorkspace },
    { capabilityId: "longform", actionId: "apply_forecast_to_focus", profileId: "longform-novel", risk: "recoverable-write", handler: applyForecastToFocus },
    { capabilityId: "longform", actionId: "recover_chapter", profileId: "longform-novel", risk: "recoverable-write", handler: recoverChapter },
    { capabilityId: "longform", actionId: "revalidate_held_chapter", profileId: "longform-novel", risk: "recoverable-write", handler: revalidateHeldChapter },
    { capabilityId: "longform", actionId: "book_status", profileId: "longform-novel", risk: "read", handler: bookStatus },
    { capabilityId: "longform", actionId: "get_forecast", profileId: "longform-novel", risk: "read", handler: getForecast },
    {
        capabilityId: "workspace",
        actionId: "bind_reference_novel",
        profileId: "workspace-default",
        risk: "recoverable-write",
        handler: bindReferenceNovel,
    },
    { capabilityId: "workspace", actionId: "ingest_material", profileId: "workspace-default", risk: "recoverable-write", handler: ingestMaterial },
    { capabilityId: "workspace", actionId: "retrieve_material", profileId: "workspace-default", risk: "read", handler: retrieveMaterial },
    { capabilityId: "workspace", actionId: "list_works", profileId: "workspace-default", risk: "read", handler: listWorks },
    { capabilityId: "workspace", actionId: "list_crew_models", profileId: "workspace-default", risk: "read", handler: listCrewModels },
    { capabilityId: "workspace", actionId: "set_crew_models", profileId: "workspace-default", risk: "recoverable-write", handler: setCrewModels },
    { capabilityId: "workspace", actionId: "inspect_work", profileId: "workspace-default", risk: "read", handler: inspectWork },
    { capabilityId: "workspace", actionId: "grep_workspace", profileId: "workspace-default", risk: "read", handler: grepWorkspace },
    { capabilityId: "workspace", actionId: "configure_notify", profileId: "workspace-default", risk: "recoverable-write", handler: configureNotify },
    { capabilityId: "workspace", actionId: "configure_research_api", profileId: "workspace-default", risk: "recoverable-write", handler: configureResearchApi },
    { capabilityId: "workspace", actionId: "list_artifact_revisions", profileId: "workspace-default", risk: "read", handler: listArtifactRevisionsAction },
    { capabilityId: "workspace", actionId: "replace_work_artifact", profileId: "workspace-default", risk: "recoverable-write", handler: replaceWorkArtifact },
    { capabilityId: "workspace", actionId: "adopt_work_revision", profileId: "workspace-default", risk: "recoverable-write", handler: adoptWorkRevisionAction },
    { capabilityId: "longform", actionId: "propose_author_edit_scope", profileId: "longform-novel", risk: "read", handler: proposeAuthorEditScope },
    {
        capabilityId: "longform",
        actionId: "apply_author_edit_scopes",
        profileId: "longform-novel",
        risk: "recoverable-write",
        requiresConfirmation: true,
        handler: applyAuthorEditScopes,
    },
    { capabilityId: "interactive-world", actionId: "play_revise", profileId: "interactive-world", risk: "recoverable-write", handler: playRevise },
    { capabilityId: "interactive-world", actionId: "play_edit", profileId: "interactive-world", risk: "recoverable-write", handler: playEdit },
    { capabilityId: "interactive-world", actionId: "inspect_play", profileId: "interactive-world", risk: "read", handler: inspectPlay },
    { capabilityId: "interactive-film", actionId: "inspect_story_graph", profileId: "interactive-film", risk: "read", handler: inspectStoryGraph },
    { capabilityId: "translation", actionId: "translation_revise", profileId: "translation", risk: "recoverable-write", handler: translationRevise },
    { capabilityId: "translation", actionId: "translation_export", profileId: "translation", risk: "read", handler: translationExport },
    { capabilityId: "script", actionId: "script_revise", profileId: "script", risk: "recoverable-write", handler: scriptRevise },
    { capabilityId: "storyboard", actionId: "storyboard_revise", profileId: "storyboard", risk: "recoverable-write", handler: storyboardRevise },
];

export function listRegisteredActions(): readonly RegisteredAction[] {
    return ACTIONS;
}

export function getRegisteredAction(actionId: string): RegisteredAction | undefined {
    return ACTIONS.find((a) => a.actionId === actionId);
}

export function assertActionAllowed(actionId: HarnessActionId, profileId: WorkProfileId = "longform-novel"): RegisteredAction {
    const action = getRegisteredAction(actionId);
    if (!action) throw new Error(`Unknown harness action: ${actionId}`);
    const profile = requireProfile(profileId);
    if (!profile.capabilityIds.includes(action.capabilityId) && profileId !== action.profileId) {
        // Allow if the action's own profile capabilities include it when caller uses matching profile
        const actionProfile = requireProfile(action.profileId);
        if (!actionProfile.capabilityIds.includes(action.capabilityId)) {
            throw new Error(`Action ${actionId} not allowed for profile ${profileId}`);
        }
    }
    if (profileId !== "workspace-default" && profileId !== action.profileId) {
        const caller = requireProfile(profileId);
        if (!caller.capabilityIds.includes(action.capabilityId)) {
            throw new Error(`Profile ${profileId} lacks capability ${action.capabilityId}`);
        }
    }
    return action;
}
