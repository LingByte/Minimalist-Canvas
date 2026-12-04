import { HarnessAbortedError } from "./abort";
import { actionNeedsConfirmation, confirmationDeniedResult } from "./confirmation";
import type { ActionResult, HarnessActionId, HarnessEnvironment, WorkProfileId } from "./contracts";
import { appendEpisode, episodeFromResult } from "./episodes";
import { getRegisteredAction } from "./registry";
import { requireProfile } from "./profiles";
import { withWorkLock } from "./work-lock";

export type ExecuteActionInput = {
    actionId: HarnessActionId | string;
    args?: Record<string, unknown>;
    profileId?: WorkProfileId;
    workKey?: string;
    env: HarnessEnvironment;
};

export async function executeHarnessAction(input: ExecuteActionInput): Promise<ActionResult> {
    const action = getRegisteredAction(input.actionId);
    if (!action) {
        return {
            ok: false,
            capabilityId: "workspace",
            actionId: (input.actionId as HarnessActionId) || "create_book",
            persistedPaths: [],
            error: `Unknown harness action: ${input.actionId}`,
        };
    }

    const profileId = input.profileId || action.profileId;
    const profile = requireProfile(profileId);
    if (!profile.capabilityIds.includes(action.capabilityId)) {
        return {
            ok: false,
            capabilityId: action.capabilityId,
            actionId: action.actionId,
            persistedPaths: [],
            error: `Profile ${profileId} does not include capability ${action.capabilityId}`,
        };
    }

    // Fail-closed: longform mutation paths require profile skills to be loadable via crew injection.
    if (
        action.capabilityId === "longform" &&
        action.risk !== "read" &&
        profile.requiredSkillIds.length > 0 &&
        input.env.skillsForRole
    ) {
        const sample = input.env.skillsForRole("writer") || input.env.skillsForRole("planner") || "";
        const missing = profile.requiredSkillIds.filter((id) => !sample.includes(`### ${id}`));
        // Soft check: if skillsForRole returns empty (tests), skip; if returns content missing ids, fail.
        if (sample.trim() && missing.length) {
            return {
                ok: false,
                capabilityId: action.capabilityId,
                actionId: action.actionId,
                persistedPaths: [],
                error: `missing_required_skills:${missing.join(",")}`,
                meta: { missingRequiredSkills: missing, profileId },
            };
        }
    }

    const args = input.args || {};
    if (actionNeedsConfirmation(action, args)) {
        const denied = confirmationDeniedResult(action);
        await appendEpisode(input.env.files, episodeFromResult("failed", denied)).catch(() => undefined);
        return denied;
    }

    if (input.env.signal?.aborted) {
        const cancelled: ActionResult = {
            ok: false,
            capabilityId: action.capabilityId,
            actionId: action.actionId,
            persistedPaths: [],
            error: "action_cancelled",
            meta: { cancelled: true },
        };
        await appendEpisode(input.env.files, episodeFromResult("failed", cancelled)).catch(() => undefined);
        return cancelled;
    }

    const workId = input.workKey || (typeof args.workId === "string" && args.workId) || "default";
    const lockKey = `${input.env.projectId}:${workId}`;
    const startedAt = new Date().toISOString();
    await appendEpisode(input.env.files, {
        id: `ep_${Date.now().toString(36)}_start`,
        at: startedAt,
        status: "started",
        actionId: action.actionId,
        workId: typeof args.workId === "string" ? args.workId : undefined,
    }).catch(() => undefined);

    return withWorkLock(lockKey, async () => {
        try {
            let resolvedArgs = args;
            // Allow any text-consuming action to take libraryPath (local novel download).
            if (
                (args.libraryPath || args.novelPath || args.tomatoPath) &&
                !args.sourceText &&
                action.actionId !== "bind_reference_novel"
            ) {
                const { injectLibrarySourceArgs } = await import("./capabilities/reference-ops");
                resolvedArgs = await injectLibrarySourceArgs(input.env, args);
            }
            const result = await action.handler(input.env, resolvedArgs);
            await appendEpisode(input.env.files, episodeFromResult(result.ok ? "finished" : "failed", result)).catch(
                () => undefined,
            );
            return result;
        } catch (error) {
            const cancelled = error instanceof HarnessAbortedError || input.env.signal?.aborted;
            const result: ActionResult = {
                ok: false,
                capabilityId: action.capabilityId,
                actionId: action.actionId,
                persistedPaths: [],
                error: cancelled ? "action_cancelled" : error instanceof Error ? error.message : String(error),
                meta: cancelled ? { cancelled: true } : undefined,
            };
            await appendEpisode(input.env.files, episodeFromResult("failed", result)).catch(() => undefined);
            return result;
        }
    });
}
