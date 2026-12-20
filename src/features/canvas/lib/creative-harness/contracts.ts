/** Clean-room Creative Harness contracts. */

export type CapabilityId =
    | "workspace"
    | "longform"
    | "short-fiction"
    | "script"
    | "storyboard"
    | "interactive-film"
    | "interactive-world"
    | "adaptation"
    | "translation"
    | "visual";

export type WorkProfileId =
    | "workspace-default"
    | "longform-novel"
    | "short-fiction"
    | "script"
    | "storyboard"
    | "interactive-film"
    | "interactive-world"
    | "translation"
    | "visual-asset";

export type ActionRisk = "read" | "recoverable-write" | "destructive-write";

export type HarnessActionId =
    | "create_book"
    | "write_chapters"
    | "run_novel_pipeline"
    | "review_chapter"
    | "revise_chapter"
    | "resync_chapter_state"
    | "forecast_branches"
    | "revise_foundation"
    | "import_story"
    | "market_research"
    | "export_manuscript"
    | "illustrate_play"
    | "spawn_crew_worker"
    | "crew_roundtable"
    | "detect_aigc"
    | "style_analyze"
    | "style_import"
    | "schedule_write"
    | "select_forecast_branch"
    | "analytics_snapshot"
    | "short_fiction_run"
    | "short_fiction_revise"
    | "script_create"
    | "storyboard_create"
    | "interactive_film_create"
    | "draft_structure"
    | "connect_choice"
    | "remove_node"
    | "play_start"
    | "play_step"
    | "fanfic_create"
    | "spinoff_create"
    | "imitation_create"
    | "continuation_import"
    | "translation_create"
    | "generate_cover"
    | "set_author_intent"
    | "set_current_focus"
    | "write_truth_file"
    | "patch_chapter_text"
    | "replace_chapter_text"
    | "delete_latest_chapter"
    | "rename_entity"
    | "import_chapters"
    | "import_canon"
    | "refresh_fanfic_canon"
    | "ingest_material"
    | "retrieve_material"
    | "list_works"
    | "list_crew_models"
    | "set_crew_models"
    | "inspect_work"
    | "grep_workspace"
    | "get_forecast"
    | "play_revise"
    | "play_edit"
    | "inspect_play"
    | "inspect_story_graph"
    | "translation_revise"
    | "translation_export"
    | "script_revise"
    | "storyboard_revise"
    | "cover_revise"
    | "configure_notify"
    | "configure_research_api"
    | "rewrite_chapter"
    | "commit_rewrite_workspace"
    | "discard_rewrite_workspace"
    | "preview_rewrite_workspace"
    | "apply_forecast_to_focus"
    | "recover_chapter"
    | "revalidate_held_chapter"
    | "book_status"
    | "bind_reference_novel"
    | "list_artifact_revisions"
    | "replace_work_artifact"
    | "adopt_work_revision"
    | "propose_author_edit_scope"
    | "apply_author_edit_scopes";

/**
 * Runtime mirror of HarnessActionId for the creative_execute tool schema. Kept here (no
 * imports) so the agent tool layer can expose it as an enum without pulling the harness
 * capability graph into its static bundle; the type below fails to compile if the two
 * lists drift, and the regression suite checks registry.ts against it.
 */
export const CREATIVE_ACTION_IDS = [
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
    "resync_chapter_state",
    "retrieve_material",
    "revalidate_held_chapter",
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
] as const satisfies readonly HarnessActionId[];

type MissingActionId = Exclude<HarnessActionId, (typeof CREATIVE_ACTION_IDS)[number]>;
// Compile-time guard: every HarnessActionId must appear in CREATIVE_ACTION_IDS.
const allActionIdsListed: [MissingActionId] extends [never] ? true : never = true;
void allActionIdsListed;

export type ReviseMode = "spot-fix" | "polish" | "rewrite" | "rework" | "anti-detect";

export type ActionResult = {
    ok: boolean;
    capabilityId: CapabilityId;
    actionId: HarnessActionId;
    workId?: string;
    profileId?: WorkProfileId;
    artifactRevision?: string;
    persistedPaths: string[];
    observations?: string[];
    error?: string;
    meta?: Record<string, unknown>;
};

export type HarnessImageResult = {
    dataUrl: string;
    relativeHint?: string;
};

export type WorkProfile = {
    id: WorkProfileId;
    title: string;
    capabilityIds: CapabilityId[];
    requiredSkillIds: string[];
    recommendedSkillIds: string[];
};

export type HarnessFileStore = {
    readText: (relativePath: string) => Promise<string>;
    writeText: (relativePath: string, content: string) => Promise<void>;
    /** Optional binary write (cover art, exports, retrieval.db). */
    writeBytes?: (relativePath: string, bytes: Uint8Array) => Promise<void>;
    readBytes?: (relativePath: string) => Promise<Uint8Array>;
    exists: (relativePath: string) => Promise<boolean>;
    list: (relativeDir?: string) => Promise<{ files: string[]; directories: string[] }>;
};

export type LlmComplete = (input: {
    system: string;
    user: string;
    signal?: AbortSignal;
    /** Requested output ceiling; providers that reject it fall back to their default. */
    maxTokens?: number;
}) => Promise<string>;

export type HarnessEnvironment = {
    projectId: string;
    projectRootLabel?: string;
    files: HarnessFileStore;
    llm: LlmComplete;
    /** Isolated worker LLM (no parent chat history). Optional per-role model. */
    llmForRole?: (role: import("./crew/roles").CrewRoleId, onDelta?: (text: string) => void) => LlmComplete;
    skillsForRole?: (role: import("./crew/roles").CrewRoleId) => string;
    onSubAgent?: (event: import("./crew/events").SubAgentEvent) => void;
    crewModels?: Partial<Record<import("./crew/roles").CrewRoleId, string>>;
    /** Selectable crew model values (`channelId::model` or bare names) for validating set_crew_models. */
    modelCatalog?: string[];
    signal?: AbortSignal;
    onStage?: (stage: string, detail?: string) => void;
    /** Optional workbench image channel (cover pipeline). */
    generateImage?: (prompt: string, signal?: AbortSignal) => Promise<HarnessImageResult | null>;
};

export type ActionHandler = (
    env: HarnessEnvironment,
    args: Record<string, unknown>,
) => Promise<ActionResult>;

export type RegisteredAction = {
    capabilityId: CapabilityId;
    actionId: HarnessActionId;
    profileId: WorkProfileId;
    risk: ActionRisk;
    /** When true, agent-sourced calls need args.confirmed or source=explicit. */
    requiresConfirmation?: boolean;
    handler: ActionHandler;
};
