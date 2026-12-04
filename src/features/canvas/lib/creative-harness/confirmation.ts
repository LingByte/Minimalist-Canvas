import type { ActionRisk, HarnessActionId, RegisteredAction } from "./contracts";

/** Actions that always need an explicit confirm when invoked by the agent (not production UI). */
export const AGENT_CONFIRM_ACTIONS = new Set<HarnessActionId>([
    "delete_latest_chapter",
    "rewrite_chapter",
    "commit_rewrite_workspace",
    "replace_chapter_text",
    "apply_author_edit_scopes",
    "schedule_write",
    "remove_node",
]);

export function actionNeedsConfirmation(action: RegisteredAction, args: Record<string, unknown>): boolean {
    const source = String(args.source || "agent");
    if (source === "explicit" || source === "ui") return false;
    if (args.confirmed === true) return false;
    if (action.risk === "destructive-write") return true;
    if (action.requiresConfirmation) return true;
    if (AGENT_CONFIRM_ACTIONS.has(action.actionId)) return true;
    if (action.actionId === "write_chapters" && Number(args.count) > 1) return true;
    return false;
}

export function confirmationDeniedResult(
    action: RegisteredAction,
): {
    ok: false;
    capabilityId: RegisteredAction["capabilityId"];
    actionId: HarnessActionId;
    persistedPaths: [];
    error: string;
    meta: { confirmationRequired: true; risk: ActionRisk };
} {
    return {
        ok: false,
        capabilityId: action.capabilityId,
        actionId: action.actionId,
        persistedPaths: [],
        error: `confirmation_required:${action.actionId}`,
        meta: { confirmationRequired: true, risk: action.risk },
    };
}
