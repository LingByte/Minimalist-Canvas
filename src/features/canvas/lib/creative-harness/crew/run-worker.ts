import type { HarnessEnvironment } from "../contracts";
import { parseJsonObject } from "../json-extract";
import { LONGFORM } from "../paths";
import { requireCrewRole, type CrewRoleId } from "./roles";
import type { CrewTraceStep } from "./events";

export type { CrewTraceStep };

export type CrewRun = {
    id: string;
    trace: CrewTraceStep[];
};

const TRAJECTORY_PATH = ".minimalist/harness/trajectories.jsonl";

/**
 * Requested output ceiling for every crew turn. create_book asks the architect for the
 * whole foundation in one JSON (12K+ characters observed), which overruns the ~8K-token
 * default many providers apply and arrives truncated. requestBuiltinAgentChatTurn drops
 * the parameter and retries once if a provider rejects the ceiling.
 */
export const CREW_MAX_OUTPUT_TOKENS = 16384;

export function createCrewRun(): CrewRun {
    return { id: `crew_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`, trace: [] };
}

/** Keep unparsable crew output so a long draft is never lost to a parse failure. */
async function keepFailedOutput(
    env: HarnessEnvironment,
    runId: string,
    role: CrewRoleId,
    parts: Array<["raw" | "repaired", string]>,
): Promise<string[]> {
    const written: string[] = [];
    const stem = runId.replace(/[^A-Za-z0-9_.-]+/g, "-");
    for (const [label, text] of parts) {
        const path = `${LONGFORM.failedOutputDir}/${stem}.${label}.md`;
        try {
            await env.files.writeText(
                path,
                [
                    `<!-- crew role: ${role} · ${label} · chars: ${text.length} · at: ${new Date().toISOString()} -->`,
                    "",
                    text,
                    "",
                ].join("\n"),
            );
            written.push(path);
        } catch {
            // best effort: diagnostics must not mask the original failure
        }
    }
    return written;
}

/**
 * Isolated sub-agent turn: own system+user, optional role model, skill methods only.
 * Never inherits parent chat history.
 */
export async function runCrewWorker(
    env: HarnessEnvironment,
    run: CrewRun,
    roleId: CrewRoleId,
    user: string,
): Promise<string> {
    const role = requireCrewRole(roleId);
    const runId = `${run.id}:${role.id}:${run.trace.length}`;
    const skill = env.skillsForRole?.(role.id)?.trim() || "";
    const system = [role.system, skill ? `\n## 本工种方法（无写权限）\n${skill}` : ""].filter(Boolean).join("\n");
    const model = env.crewModels?.[role.id] || "";
    env.onStage?.(role.id, role.titleZh);
    env.onSubAgent?.({ type: "start", runId, role: role.id, titleZh: role.titleZh, model });

    try {
        const llm = env.llmForRole?.(role.id, (delta) => {
            env.onSubAgent?.({ type: "delta", runId, role: role.id, titleZh: role.titleZh, model, text: delta });
        }) || env.llm;
        const text = await llm({ system, user, signal: env.signal, maxTokens: CREW_MAX_OUTPUT_TOKENS });
        run.trace.push({ role: role.id, titleZh: role.titleZh, ok: true, model: model || undefined });
        env.onSubAgent?.({ type: "end", runId, role: role.id, titleZh: role.titleZh, model, text: text.slice(0, 1600) });
        await appendTrajectory(env, {
            at: new Date().toISOString(),
            crewId: run.id,
            runId,
            role: role.id,
            ok: true,
            model: model || undefined,
            userChars: user.length,
            outputChars: text.length,
        });
        return text;
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        run.trace.push({ role: role.id, titleZh: role.titleZh, ok: false, detail, model: model || undefined });
        env.onSubAgent?.({ type: "end", runId, role: role.id, titleZh: role.titleZh, model, error: detail });
        await appendTrajectory(env, {
            at: new Date().toISOString(),
            crewId: run.id,
            runId,
            role: role.id,
            ok: false,
            error: detail,
            model: model || undefined,
        });
        throw error;
    }
}

export async function runCrewJson<T extends Record<string, unknown>>(
    env: HarnessEnvironment,
    run: CrewRun,
    roleId: CrewRoleId,
    user: string,
): Promise<T | null> {
    const text = await runCrewWorker(env, run, roleId, user);
    const parsed = parseJsonObject<T>(text);
    if (parsed) return parsed;
    return repairCrewJson<T>(env, run, roleId, text);
}

/** Isolated workers in parallel — each still has its own session/model/trajectory. */
export async function runCrewWorkersParallel(
    env: HarnessEnvironment,
    run: CrewRun,
    jobs: Array<{ role: CrewRoleId; user: string }>,
): Promise<Array<{ role: CrewRoleId; text: string; error?: string }>> {
    return Promise.all(
        jobs.map(async (job) => {
            try {
                const text = await runCrewWorker(env, run, job.role, job.user);
                return { role: job.role, text };
            } catch (error) {
                return {
                    role: job.role,
                    text: "",
                    error: error instanceof Error ? error.message : String(error),
                };
            }
        }),
    );
}

async function appendTrajectory(env: HarnessEnvironment, record: Record<string, unknown>) {
    try {
        const prev = (await env.files.exists(TRAJECTORY_PATH)) ? await env.files.readText(TRAJECTORY_PATH) : "";
        await env.files.writeText(TRAJECTORY_PATH, `${prev}${JSON.stringify(record)}\n`);
    } catch {
        // trajectory is observational
    }
}

async function repairCrewJson<T extends Record<string, unknown>>(
    env: HarnessEnvironment,
    run: CrewRun,
    roleId: CrewRoleId,
    raw: string,
): Promise<T | null> {
    const role = requireCrewRole(roleId);
    const runId = `${run.id}:${role.id}:json-repair`;
    const model = env.crewModels?.[role.id] || "";
    env.onStage?.(role.id, `${role.titleZh} JSON 修复`);
    env.onSubAgent?.({ type: "start", runId, role: role.id, titleZh: `${role.titleZh} JSON 修复`, model });
    await appendTrajectory(env, {
        at: new Date().toISOString(),
        crewId: run.id,
        runId,
        role: role.id,
        ok: false,
        model: model || undefined,
        error: "invalid-json-first-pass",
        outputChars: raw.length,
    });

    try {
        const llm =
            env.llmForRole?.(role.id, (delta) => {
                env.onSubAgent?.({ type: "delta", runId, role: role.id, titleZh: `${role.titleZh} JSON 修复`, model, text: delta });
            }) || env.llm;
        const repairedText = await llm({
            system: "你是 JSON 修复器。把用户给出的内容整理成严格合法的 JSON 对象。只输出 JSON 对象本身，不要解释，不要 markdown 代码块。",
            user: [
                "把下面内容修复为严格合法的 JSON 对象。",
                "要求：",
                "1. 只能输出一个 JSON object。",
                "2. 保留原意，缺字段可留空字符串、空数组、空对象，但不要省略主结构。",
                "3. 不要输出解释、注释、代码块。",
                "",
                raw,
            ].join("\n"),
            signal: env.signal,
            maxTokens: CREW_MAX_OUTPUT_TOKENS,
        });
        const repaired = parseJsonObject<T>(repairedText);
        const failedPaths = repaired ? [] : await keepFailedOutput(env, runId, role.id, [
            ["raw", raw],
            ["repaired", repairedText],
        ]);
        const failedError = repaired
            ? undefined
            : `invalid-json-after-repair${failedPaths.length ? ` (raw output kept: ${failedPaths.join(", ")})` : ""}`;
        env.onSubAgent?.({
            type: "end",
            runId,
            role: role.id,
            titleZh: `${role.titleZh} JSON 修复`,
            model,
            text: repairedText.slice(0, 1600),
            error: failedError,
        });
        await appendTrajectory(env, {
            at: new Date().toISOString(),
            crewId: run.id,
            runId,
            role: role.id,
            ok: Boolean(repaired),
            model: model || undefined,
            userChars: raw.length,
            outputChars: repairedText.length,
            error: repaired ? undefined : "invalid-json-after-repair",
            failedPaths: failedPaths.length ? failedPaths : undefined,
        });
        return repaired;
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        env.onSubAgent?.({ type: "end", runId, role: role.id, titleZh: `${role.titleZh} JSON 修复`, model, error: detail });
        await appendTrajectory(env, {
            at: new Date().toISOString(),
            crewId: run.id,
            runId,
            role: role.id,
            ok: false,
            model: model || undefined,
            error: detail,
        });
        return null;
    }
}
