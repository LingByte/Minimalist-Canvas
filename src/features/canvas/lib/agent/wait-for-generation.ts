import { CONTRACT_IMAGE_TIMEOUT_MS } from "@canvas/lib/contract-image";
import { VIDEO_POLL_TIMEOUT_MS } from "@canvas/constant/video-generation";
import type { CanvasAgentSnapshot } from "@canvas/lib/canvas/canvas-agent-ops";
import { useAgentStore } from "@canvas/stores/use-agent-store";
import { useWorkbenchAgentStore, type WorkbenchGenerationTask } from "@canvas/stores/use-workbench-agent-store";
import { CanvasNodeType, type CanvasNodeData } from "@canvas/types/canvas";

export type GenerationWaitStatus = "idle" | "queued" | "running" | "succeeded" | "failed" | "missing";

export type CanvasGenerationWaitItem = {
    id: string;
    title?: string;
    type?: string;
    status: GenerationWaitStatus;
    hasMedia?: boolean;
    error?: string;
};

export type CanvasGenerationWaitResult = {
    waited: boolean;
    timedOut: boolean;
    notStarted: boolean;
    succeeded: number;
    failed: number;
    running: number;
    results: CanvasGenerationWaitItem[];
};

export type WorkbenchGenerationWaitResult = {
    waited: boolean;
    timedOut: boolean;
    notStarted: boolean;
    task: WorkbenchGenerationTask | null;
};

export type WaitForGenerationOptions = {
    signal?: AbortSignal;
    timeoutMs?: number;
    pollMs?: number;
    startGraceMs?: number;
    now?: () => number;
    sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
    getSnapshot?: () => CanvasAgentSnapshot | null;
    getWorkbenchTask?: (taskId: string) => WorkbenchGenerationTask | null;
    onProgress?: (pending: number, total: number) => void;
};

const MEDIA_OR_TEXT = new Set<string>([CanvasNodeType.Image, CanvasNodeType.Video, CanvasNodeType.Audio, CanvasNodeType.Text, CanvasNodeType.Config]);
const IS_TEST = typeof process !== "undefined" && Boolean(process.env.VITEST);
const DEFAULT_POLL_MS = IS_TEST ? 20 : 400;
const DEFAULT_START_GRACE_MS = IS_TEST ? 60 : 4_000;
const TIMEOUT_BUFFER_MS = 30_000;

export function canvasGenerationTimeoutMs(modes: Array<string | undefined>) {
    const hasVideo = modes.some((mode) => mode === "video");
    return (hasVideo ? VIDEO_POLL_TIMEOUT_MS : CONTRACT_IMAGE_TIMEOUT_MS) + TIMEOUT_BUFFER_MS;
}

export function workbenchGenerationTimeoutMs(kind: "image" | "video") {
    return (kind === "video" ? VIDEO_POLL_TIMEOUT_MS : CONTRACT_IMAGE_TIMEOUT_MS) + TIMEOUT_BUFFER_MS;
}

export function preferLiveCanvasSnapshot(applied: CanvasAgentSnapshot | null | undefined, store: CanvasAgentSnapshot | null | undefined) {
    if (!applied) return store || null;
    if (!store || store.projectId !== applied.projectId) return applied;
    const storeIds = new Set(store.nodes.map((node) => node.id));
    if (applied.nodes.some((node) => !storeIds.has(node.id))) return applied;
    return store;
}

export function readLiveCanvasSnapshot(fallback?: CanvasAgentSnapshot | null) {
    return useAgentStore.getState().canvasContext?.snapshot ?? fallback ?? null;
}

export async function waitForCanvasGeneration(
    targetIds: string[],
    before: CanvasAgentSnapshot,
    modes: Array<string | undefined> = [],
    options: WaitForGenerationOptions = {},
): Promise<CanvasGenerationWaitResult> {
    const ids = [...new Set(targetIds.filter(Boolean))];
    if (!ids.length) {
        return emptyCanvasWait();
    }
    const beforeIds = new Set(before.nodes.map((node) => node.id));
    const beforePrints = new Map(before.nodes.map((node) => [node.id, nodeFingerprint(node)]));
    const timeoutMs = options.timeoutMs ?? canvasGenerationTimeoutMs(modes);
    const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
    const startGraceMs = options.startGraceMs ?? DEFAULT_START_GRACE_MS;
    const now = options.now ?? Date.now;
    const sleep = options.sleep ?? defaultSleep;
    const getSnapshot = options.getSnapshot ?? (() => readLiveCanvasSnapshot(before));
    const startedAt = now();
    let started = false;

    while (true) {
        throwIfAborted(options.signal);
        const snapshot = getSnapshot() || before;
        const watched = collectWatchedNodes(snapshot, ids, beforeIds);
        const running = watched.filter((node) => nodeIsRunning(node));
        const changed = watched.some((node) => !beforeIds.has(node.id) || beforePrints.get(node.id) !== nodeFingerprint(node));
        if (running.length || changed) started = true;
        options.onProgress?.(running.length, Math.max(watched.length, ids.length));

        if (started && !running.length) {
            return summarizeCanvasWait(ids, snapshot, beforeIds, { waited: true, timedOut: false, notStarted: false });
        }
        const elapsed = now() - startedAt;
        if (!started && elapsed >= startGraceMs) {
            return summarizeCanvasWait(ids, snapshot, beforeIds, { waited: true, timedOut: false, notStarted: true });
        }
        if (elapsed >= timeoutMs) {
            return summarizeCanvasWait(ids, snapshot, beforeIds, { waited: true, timedOut: true, notStarted: !started });
        }
        await sleep(pollMs, options.signal);
    }
}

export async function waitForWorkbenchGeneration(
    taskId: string | undefined,
    kind: "image" | "video",
    options: WaitForGenerationOptions = {},
): Promise<WorkbenchGenerationWaitResult> {
    if (!taskId) return { waited: false, timedOut: false, notStarted: true, task: null };
    const timeoutMs = options.timeoutMs ?? workbenchGenerationTimeoutMs(kind);
    const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
    const startGraceMs = options.startGraceMs ?? DEFAULT_START_GRACE_MS;
    const now = options.now ?? Date.now;
    const sleep = options.sleep ?? defaultSleep;
    const getTask = options.getWorkbenchTask ?? ((id: string) => useWorkbenchAgentStore.getState().tasks.find((task) => task.id === id) || null);
    const startedAt = now();
    let started = false;

    while (true) {
        throwIfAborted(options.signal);
        const task = getTask(taskId);
        if (!task) {
            if (now() - startedAt >= startGraceMs) return { waited: true, timedOut: false, notStarted: true, task: null };
        } else {
            if (task.status === "running" || task.status === "succeeded" || task.status === "failed") started = true;
            options.onProgress?.(task.status === "succeeded" || task.status === "failed" ? 0 : 1, 1);
            if (task.status === "succeeded" || task.status === "failed") {
                return { waited: true, timedOut: false, notStarted: false, task };
            }
            if (!started && now() - startedAt >= startGraceMs) {
                return { waited: true, timedOut: false, notStarted: true, task };
            }
        }
        if (now() - startedAt >= timeoutMs) {
            return { waited: true, timedOut: true, notStarted: !started, task: getTask(taskId) };
        }
        await sleep(pollMs, options.signal);
    }
}

function emptyCanvasWait(): CanvasGenerationWaitResult {
    return { waited: false, timedOut: false, notStarted: false, succeeded: 0, failed: 0, running: 0, results: [] };
}

function collectWatchedNodes(snapshot: CanvasAgentSnapshot, targetIds: string[], beforeIds: Set<string>) {
    const targets = new Set(targetIds);
    return snapshot.nodes.filter((node) => targets.has(node.id) || (!beforeIds.has(node.id) && MEDIA_OR_TEXT.has(node.type)));
}

function nodeIsRunning(node: CanvasNodeData) {
    const slots = node.metadata?.images;
    if (Array.isArray(slots) && slots.length) {
        if (slots.some((slot) => slot.status === "loading")) return true;
        if (slots.every((slot) => slot.status === "success" || slot.status === "error")) return false;
    }
    return node.metadata?.status === "loading";
}

function nodeTerminalStatus(node: CanvasNodeData): GenerationWaitStatus {
    if (nodeIsRunning(node)) return "running";
    const slots = node.metadata?.images;
    if (Array.isArray(slots) && slots.length) {
        if (slots.some((slot) => slot.status === "success")) return "succeeded";
        if (slots.every((slot) => slot.status === "error")) return "failed";
    }
    if (node.metadata?.status === "success") return "succeeded";
    if (node.metadata?.status === "error") return "failed";
    if (node.metadata?.status === "idle") return "idle";
    if (node.metadata?.content) return "succeeded";
    return "idle";
}

function nodeFingerprint(node: CanvasNodeData) {
    const slots = Array.isArray(node.metadata?.images) ? node.metadata.images.map((slot) => `${slot.id}:${slot.status}:${slot.content ? 1 : 0}`).join(",") : "";
    return [node.metadata?.status || "", node.metadata?.content || "", node.metadata?.errorDetails || "", slots].join("|");
}

function summarizeCanvasWait(
    targetIds: string[],
    snapshot: CanvasAgentSnapshot,
    beforeIds: Set<string>,
    flags: { waited: boolean; timedOut: boolean; notStarted: boolean },
): CanvasGenerationWaitResult {
    const byId = new Map(snapshot.nodes.map((node) => [node.id, node]));
    const spawned = snapshot.nodes.filter((node) => !beforeIds.has(node.id) && MEDIA_OR_TEXT.has(node.type));
    const resultNodes = [
        ...targetIds.map((id) => byId.get(id)).filter((node): node is CanvasNodeData => Boolean(node)),
        ...spawned.filter((node) => !targetIds.includes(node.id)),
    ];
    const missing = targetIds.filter((id) => !byId.has(id)).map((id) => ({ id, status: "missing" as const }));
    const results: CanvasGenerationWaitItem[] = [
        ...resultNodes.map((node) => ({
            id: node.id,
            title: node.title,
            type: node.type,
            status: nodeTerminalStatus(node),
            hasMedia: Boolean(node.metadata?.content),
            ...(node.metadata?.errorDetails ? { error: node.metadata.errorDetails } : {}),
        })),
        ...missing,
    ];
    return {
        ...flags,
        succeeded: results.filter((item) => item.status === "succeeded").length,
        failed: results.filter((item) => item.status === "failed" || item.status === "missing").length,
        running: results.filter((item) => item.status === "running" || item.status === "queued").length,
        results,
    };
}

function throwIfAborted(signal?: AbortSignal) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
}

function defaultSleep(ms: number, signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
            reject(new DOMException("Aborted", "AbortError"));
            return;
        }
        const timer = setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            clearTimeout(timer);
            reject(new DOMException("Aborted", "AbortError"));
        };
        signal?.addEventListener("abort", onAbort, { once: true });
    });
}
