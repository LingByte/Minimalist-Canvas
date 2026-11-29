/**
 * Durable overnight-style write scheduler.
 * Job state: `.minimalist/harness/schedule-daemon.json`
 *
 * - In-app loop ticks while the desktop app process is alive (any workspace mode).
 * - Failed chapters auto-retry with backoff (maxRetries).
 * - Env builder can be hot-swapped without aborting an in-flight chapter.
 * - Optional macOS LaunchAgent relaunches the app so queued jobs resume after quit.
 */
import type { ActionResult, HarnessEnvironment } from "./contracts";

export const SCHEDULE_DAEMON_PATH = ".minimalist/harness/schedule-daemon.json";
export const OVERNIGHT_RELAUNCH_MARKER = ".minimalist/harness/overnight-relaunch.json";

export type ScheduleDaemonJob = {
    version: 1;
    status: "queued" | "running" | "paused" | "done" | "failed" | "aborted" | "waiting_model";
    remaining: number;
    total: number;
    done: number;
    intervalMs: number;
    dailyCap: number;
    doneToday: number;
    dayKey: string;
    nextAt: string;
    startedAt: string;
    updatedAt: string;
    lastError?: string;
    retryCount?: number;
    maxRetries?: number;
    /** Prefer OS relaunch agent so jobs continue after app quit (macOS). */
    keepAlive?: boolean;
    args?: Record<string, unknown>;
    log: Array<{ at: string; ok: boolean; error?: string; chapter?: number; retry?: number }>;
};

type DaemonHandle = {
    timer: ReturnType<typeof setTimeout> | null;
    /** Soft stop: finish current chapter, then exit loop. */
    stopAfterCurrent: boolean;
    /** Hard abort only when explicitly requested. */
    abort: AbortController;
    writing: boolean;
};

const handles = new Map<string, DaemonHandle>();
const envBuilders = new Map<string, () => Promise<HarnessEnvironment | null>>();
const tickListeners = new Map<string, Set<(job: ScheduleDaemonJob) => void>>();

/** Local calendar day (not UTC) for dailyCap boundaries. */
export function dayKey(d = new Date()): string {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
}

export async function readScheduleJob(files: HarnessEnvironment["files"]): Promise<ScheduleDaemonJob | null> {
    if (!(await files.exists(SCHEDULE_DAEMON_PATH))) return null;
    try {
        return JSON.parse(await files.readText(SCHEDULE_DAEMON_PATH)) as ScheduleDaemonJob;
    } catch {
        return null;
    }
}

export async function writeScheduleJob(files: HarnessEnvironment["files"], job: ScheduleDaemonJob): Promise<void> {
    await files.writeText(SCHEDULE_DAEMON_PATH, JSON.stringify(job, null, 2));
}

export function buildScheduleJob(input: {
    count: number;
    intervalMs?: number;
    dailyCap?: number;
    maxRetries?: number;
    keepAlive?: boolean;
    args?: Record<string, unknown>;
    existing?: ScheduleDaemonJob | null;
}): ScheduleDaemonJob {
    const now = new Date();
    const total = Math.max(1, Math.min(input.count, 100));
    return {
        version: 1,
        status: "queued",
        remaining: total,
        total,
        done: 0,
        intervalMs: Math.max(0, Number(input.intervalMs) || 0),
        dailyCap: Math.max(0, Number(input.dailyCap) || 0),
        doneToday: input.existing?.dayKey === dayKey(now) ? input.existing.doneToday : 0,
        dayKey: dayKey(now),
        nextAt: now.toISOString(),
        startedAt: now.toISOString(),
        updatedAt: now.toISOString(),
        retryCount: 0,
        maxRetries: input.maxRetries ?? 3,
        keepAlive: input.keepAlive !== false,
        args: input.args,
        log: [],
    };
}

/** Hot-swap env builder without stopping an in-flight write. */
export function registerScheduleDaemonEnv(
    projectId: string,
    buildEnv: () => Promise<HarnessEnvironment | null>,
) {
    envBuilders.set(projectId, buildEnv);
}

/** Clear env builder only (does not stop an in-flight chapter). */
export function clearScheduleDaemonEnv(projectId: string) {
    envBuilders.delete(projectId);
}

export function subscribeScheduleDaemon(projectId: string, listener: (job: ScheduleDaemonJob) => void) {
    const set = tickListeners.get(projectId) || new Set();
    set.add(listener);
    tickListeners.set(projectId, set);
    return () => {
        set.delete(listener);
    };
}

function emitTick(projectId: string, job: ScheduleDaemonJob) {
    tickListeners.get(projectId)?.forEach((fn) => {
        try {
            fn(job);
        } catch {
            // ignore listener errors
        }
    });
}

/**
 * Soft-stop loop. By default keeps the env builder so keepAlive / remount can resume
 * without aborting mid-chapter. Pass `clearEnv: true` when the project is fully gone.
 */
export function unregisterScheduleDaemon(projectId: string, opts?: { clearEnv?: boolean; hard?: boolean }) {
    stopScheduleDaemonLoop(projectId, Boolean(opts?.hard));
    if (opts?.clearEnv) {
        envBuilders.delete(projectId);
    }
}

export function isScheduleDaemonRunning(projectId: string): boolean {
    return handles.has(projectId);
}

export class ScheduleModelNotReadyError extends Error {
    constructor() {
        super("schedule_model_not_ready");
        this.name = "ScheduleModelNotReadyError";
    }
}

function safeDelayMs(ms: number, fallback = 5_000): number {
    if (!Number.isFinite(ms) || ms < 0) return fallback;
    return Math.min(Math.max(ms, 500), 60 * 60 * 1000);
}

async function maybeDisableRelaunch(
    files: HarnessEnvironment["files"],
    job: ScheduleDaemonJob,
    projectId?: string,
) {
    if (!job.keepAlive) return;
    void syncOvernightRelaunch(files, {
        enabled: false,
        projectId,
        intervalMinutes: Math.max(5, Math.round((job.intervalMs || 30 * 60_000) / 60_000)),
    });
}

/** Advance at most one chapter; respects dailyCap / pause / retry / model readiness. */
export async function tickScheduleDaemon(env: HarnessEnvironment): Promise<{
    job: ScheduleDaemonJob;
    result?: ActionResult;
    waited?: boolean;
}> {
    let job = (await readScheduleJob(env.files)) || buildScheduleJob({ count: 0 });
    if (job.status === "done" || job.status === "aborted" || job.status === "paused") {
        return { job };
    }
    if (job.remaining <= 0) {
        job = { ...job, status: "done", updatedAt: new Date().toISOString() };
        await writeScheduleJob(env.files, job);
        await maybeDisableRelaunch(env.files, job, env.projectId);
        return { job };
    }

    const today = dayKey();
    if (job.dayKey !== today) {
        job = { ...job, dayKey: today, doneToday: 0 };
    }
    if (job.dailyCap > 0 && job.doneToday >= job.dailyCap) {
        const tomorrow = new Date();
        tomorrow.setHours(24, 0, 0, 0);
        job = {
            ...job,
            status: "queued",
            nextAt: tomorrow.toISOString(),
            updatedAt: new Date().toISOString(),
        };
        await writeScheduleJob(env.files, job);
        return { job, waited: true };
    }

    const nextAt = Date.parse(job.nextAt);
    if (Number.isFinite(nextAt) && nextAt > Date.now() + 50) {
        return { job, waited: true };
    }

    job = { ...job, status: "running", updatedAt: new Date().toISOString() };
    await writeScheduleJob(env.files, job);

    const { writeChapters } = await import("./capabilities/longform");
    const result = await writeChapters(env, { ...(job.args || {}), count: 1, source: "explicit" });
    const entry = {
        at: new Date().toISOString(),
        ok: result.ok,
        error: result.error,
        chapter: Number(result.meta?.chapterNumber) || undefined,
        retry: job.retryCount || 0,
    };

    // Re-read disk: pause/abort during write must win over tick outcome.
    const disk = await readScheduleJob(env.files);
    const userStopped = disk?.status === "paused" || disk?.status === "aborted";

    if (!result.ok) {
        const critical = Boolean(result.meta?.critical || result.meta?.reconciliationRequired);
        const retryCount = (job.retryCount || 0) + 1;
        const maxRetries = job.maxRetries ?? 3;
        const canRetry = !critical && retryCount <= maxRetries && !userStopped;
        const backoffMs = Math.min(60 * 60 * 1000, Math.max(job.intervalMs || 5_000, 5_000) * retryCount);
        job = {
            ...(disk || job),
            status: userStopped ? disk!.status : critical ? "paused" : canRetry ? "queued" : "failed",
            remaining: disk?.remaining ?? job.remaining,
            retryCount,
            lastError: result.error,
            nextAt: canRetry && !userStopped ? new Date(Date.now() + backoffMs).toISOString() : (disk?.nextAt ?? job.nextAt),
            updatedAt: entry.at,
            log: [...(disk?.log || job.log), entry].slice(-100),
        };
        await writeScheduleJob(env.files, job);
        if (job.status === "failed" || job.status === "paused") {
            await maybeDisableRelaunch(env.files, job, env.projectId);
        }
        const { dispatchNotify } = await import("./notify");
        if (critical || job.status === "failed") {
            void dispatchNotify(env.files, {
                event: critical ? "critical-pause" : "pipeline-error",
                title: critical ? "隔夜写章已暂停（关键）" : "隔夜写章失败",
                body: result.error || "unknown error",
                projectId: env.projectId,
                chapter: entry.chapter,
                at: entry.at,
                meta: { reconciliationRequired: result.meta?.reconciliationRequired },
            });
        }
        return { job, result, waited: canRetry };
    }

    const remaining = Math.max(0, (disk?.remaining ?? job.remaining) - 1);
    const done = (disk?.done ?? job.done) + 1;
    const doneToday = (disk?.doneToday ?? job.doneToday) + 1;
    const status: ScheduleDaemonJob["status"] = userStopped
        ? disk!.status
        : remaining === 0
          ? "done"
          : "queued";
    job = {
        ...(disk || job),
        remaining,
        done,
        doneToday,
        retryCount: 0,
        status,
        nextAt: userStopped
            ? disk!.nextAt || job.nextAt
            : new Date(Date.now() + job.intervalMs).toISOString(),
        updatedAt: entry.at,
        log: [...(disk?.log || job.log), entry].slice(-100),
        lastError: undefined,
    };
    await writeScheduleJob(env.files, job);
    if (job.status === "done" || job.status === "aborted") {
        await maybeDisableRelaunch(env.files, job, env.projectId);
    }
    const { dispatchNotify } = await import("./notify");
    void dispatchNotify(env.files, {
        event: "chapter-complete",
        title: "隔夜写章完成一章",
        body: `第 ${entry.chapter ?? "?"} 章已落盘；剩余 ${remaining}`,
        projectId: env.projectId,
        chapter: entry.chapter,
        at: entry.at,
        meta: { length: result.meta?.length },
    });
    if (job.status === "done") {
        void dispatchNotify(env.files, {
            event: "schedule-done",
            title: "隔夜写章任务完成",
            body: `共完成 ${job.done} 章`,
            projectId: env.projectId,
            at: entry.at,
        });
    }
    return { job, result };
}

/** Start/resume the in-app overnight loop for a project. */
export function startScheduleDaemonLoop(
    projectId: string,
    opts?: { onTick?: (job: ScheduleDaemonJob) => void; onError?: (error: unknown) => void },
) {
    if (opts?.onTick) {
        const set = tickListeners.get(projectId) || new Set();
        set.add(opts.onTick);
        tickListeners.set(projectId, set);
    }
    if (handles.has(projectId)) return;

    const abort = new AbortController();
    const handle: DaemonHandle = { timer: null, abort, stopAfterCurrent: false, writing: false };
    handles.set(projectId, handle);

    const pump = async () => {
        if (abort.signal.aborted) {
            handles.delete(projectId);
            return;
        }
        if (handle.stopAfterCurrent && !handle.writing) {
            handles.delete(projectId);
            return;
        }

        const buildEnv = envBuilders.get(projectId);
        if (!buildEnv) {
            handle.timer = setTimeout(pump, 3000);
            return;
        }

        try {
            const env = await buildEnv();
            if (!env) {
                // Model / config not ready — wait, do not fail the job.
                const files = await (async () => {
                    const { createTauriHarnessFileStore } = await import("./tauri-file-store");
                    return createTauriHarnessFileStore(projectId);
                })().catch(() => null);
                if (files) {
                    const prev = await readScheduleJob(files);
                    if (prev && prev.status !== "paused" && prev.status !== "done" && prev.status !== "aborted") {
                        const waiting = {
                            ...prev,
                            status: "waiting_model" as const,
                            updatedAt: new Date().toISOString(),
                            lastError: "waiting for text model / AI config",
                        };
                        await writeScheduleJob(files, waiting);
                        emitTick(projectId, waiting);
                        opts?.onTick?.(waiting);
                    }
                }
                handle.timer = setTimeout(pump, 8000);
                return;
            }

            if (abort.signal.aborted) {
                handles.delete(projectId);
                return;
            }
            handle.writing = true;
            const { job, waited } = await tickScheduleDaemon({ ...env, signal: abort.signal });
            handle.writing = false;
            emitTick(projectId, job);
            opts?.onTick?.(job);

            if (handle.stopAfterCurrent) {
                handles.delete(projectId);
                return;
            }
            if (job.status === "done" || job.status === "aborted" || job.status === "paused") {
                handles.delete(projectId);
                return;
            }
            if (job.status === "failed") {
                handles.delete(projectId);
                return;
            }

            const parsedNext = Date.parse(job.nextAt);
            const delay = waited
                ? safeDelayMs(Number.isFinite(parsedNext) ? parsedNext - Date.now() : NaN, 5_000)
                : safeDelayMs(job.intervalMs || 250, 250);
            handle.timer = setTimeout(pump, delay);
        } catch (error) {
            handle.writing = false;
            opts?.onError?.(error);
            handle.timer = setTimeout(pump, 15_000);
        }
    };

    void pump();
}

/** Soft-stop: let current chapter finish, then stop. */
export function stopScheduleDaemonLoop(projectId: string, hard = false) {
    const handle = handles.get(projectId);
    if (!handle) return;
    if (hard) {
        handle.abort.abort();
        if (handle.timer) clearTimeout(handle.timer);
        handles.delete(projectId);
        return;
    }
    handle.stopAfterCurrent = true;
    if (!handle.writing) {
        if (handle.timer) clearTimeout(handle.timer);
        handles.delete(projectId);
    }
}

export async function pauseScheduleDaemon(files: HarnessEnvironment["files"], projectId: string) {
    const job = await readScheduleJob(files);
    if (!job) return null;
    const next = { ...job, status: "paused" as const, updatedAt: new Date().toISOString() };
    await writeScheduleJob(files, next);
    stopScheduleDaemonLoop(projectId, false);
    emitTick(projectId, next);
    return next;
}

export async function resumeScheduleDaemon(files: HarnessEnvironment["files"], projectId: string) {
    const job = await readScheduleJob(files);
    if (!job) return null;
    const next: ScheduleDaemonJob = {
        ...job,
        status: "queued",
        nextAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        lastError: undefined,
    };
    await writeScheduleJob(files, next);
    startScheduleDaemonLoop(projectId);
    emitTick(projectId, next);
    if (next.keepAlive) {
        void syncOvernightRelaunch(files, {
            enabled: true,
            projectId,
            intervalMinutes: Math.max(5, Math.round((next.intervalMs || 30 * 60_000) / 60_000)),
        });
    }
    return next;
}

/** Re-queue a failed job for another attempt. */
export async function retryScheduleDaemon(files: HarnessEnvironment["files"], projectId: string) {
    const job = await readScheduleJob(files);
    if (!job) return null;
    const next: ScheduleDaemonJob = {
        ...job,
        status: "queued",
        retryCount: 0,
        nextAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        lastError: undefined,
    };
    await writeScheduleJob(files, next);
    startScheduleDaemonLoop(projectId);
    emitTick(projectId, next);
    if (next.keepAlive) {
        void syncOvernightRelaunch(files, {
            enabled: true,
            projectId,
            intervalMinutes: Math.max(5, Math.round((next.intervalMs || 30 * 60_000) / 60_000)),
        });
    }
    return next;
}

export type OvernightRelaunchInput = {
    enabled: boolean;
    intervalMinutes?: number;
    appName?: string;
    projectId?: string;
    openPath?: string;
};

/** Persist relaunch intent + best-effort macOS LaunchAgent install via shell. */
export async function syncOvernightRelaunch(
    files: HarnessEnvironment["files"],
    input: OvernightRelaunchInput,
): Promise<{ ok: boolean; detail: string }> {
    const interval = Math.max(5, Math.min(Number(input.intervalMinutes) || 30, 240));
    const openPath =
        input.openPath ||
        (input.projectId ? `/canvas/${input.projectId.replace(/^\/+|\/+$/g, "")}` : undefined);
    await files.writeText(
        OVERNIGHT_RELAUNCH_MARKER,
        JSON.stringify(
            {
                enabled: input.enabled,
                intervalMinutes: interval,
                projectId: input.projectId || null,
                openPath: openPath || null,
                updatedAt: new Date().toISOString(),
            },
            null,
            2,
        ),
    );

    if (typeof window === "undefined") {
        return { ok: true, detail: "marker written (non-browser)" };
    }

    try {
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("overnight_set_relaunch", {
            enabled: input.enabled,
            intervalMinutes: interval,
            appName: input.appName || "Minimalist Canvas",
            projectId: input.projectId || null,
            openPath: openPath || null,
        });
        return { ok: true, detail: input.enabled ? "launchd agent installed" : "launchd agent removed" };
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        await files.writeText(
            ".minimalist/harness/overnight-relaunch.sh",
            [
                "#!/bin/zsh",
                `# Interval: ${interval}m — reopen app so schedule daemon resumes`,
                input.projectId ? `# projectId: ${input.projectId}` : "# projectId: (none)",
                `open -a "${(input.appName || "Minimalist Canvas").replace(/"/g, "")}" || true`,
                "",
            ].join("\n"),
        );
        return { ok: false, detail: `invoke unavailable (${detail}); wrote overnight-relaunch.sh helper` };
    }
}

export type OvernightPending = {
    enabled: boolean;
    projectId?: string | null;
    openPath?: string | null;
    intervalMinutes?: number;
    updatedAt?: string;
};

export async function fetchOvernightPending(): Promise<OvernightPending | null> {
    if (typeof window === "undefined") return null;
    try {
        const { invoke } = await import("@tauri-apps/api/core");
        const pending = await invoke<OvernightPending | null>("overnight_get_pending");
        if (!pending?.enabled) return null;
        return pending;
    } catch {
        return null;
    }
}
