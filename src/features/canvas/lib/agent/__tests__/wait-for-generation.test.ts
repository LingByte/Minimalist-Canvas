import { describe, expect, it, vi } from "vitest";

import { runBuiltinAgentTool } from "@canvas/lib/agent/builtin-agent-tools";
import { preferLiveCanvasSnapshot, waitForCanvasGeneration, waitForWorkbenchGeneration } from "@canvas/lib/agent/wait-for-generation";
import { applyCanvasAgentOps, type CanvasAgentSnapshot } from "@canvas/lib/canvas/canvas-agent-ops";
import { useAgentStore } from "@canvas/stores/use-agent-store";
import { useWorkbenchAgentStore } from "@canvas/stores/use-workbench-agent-store";
import { CanvasNodeType, type CanvasNodeData, type CanvasNodeStatus } from "@canvas/types/canvas";

const node = (id: string, status: CanvasNodeStatus, extra: CanvasNodeData["metadata"] = {}): CanvasNodeData => ({
    id,
    type: CanvasNodeType.Image,
    title: id,
    position: { x: 0, y: 0 },
    width: 1,
    height: 1,
    metadata: { status, ...extra },
});

function snapshot(nodes: CanvasNodeData[]): CanvasAgentSnapshot {
    return { projectId: "p", title: "t", nodes, connections: [], selectedNodeIds: [], viewport: { x: 0, y: 0, zoom: 1 } };
}

describe("wait for generation", () => {
    it("returns after a canvas node succeeds", async () => {
        const before = snapshot([node("img-1", "idle")]);
        let current = snapshot([node("img-1", "loading")]);
        const pending = waitForCanvasGeneration(["img-1"], before, ["image"], {
            pollMs: 10,
            startGraceMs: 200,
            timeoutMs: 1000,
            getSnapshot: () => current,
        });
        setTimeout(() => {
            current = snapshot([node("img-1", "success", { content: "https://img" })]);
        }, 30);
        const result = await pending;
        expect(result.notStarted).toBe(false);
        expect(result.timedOut).toBe(false);
        expect(result.succeeded).toBe(1);
        expect(result.results[0]).toMatchObject({ id: "img-1", status: "succeeded", hasMedia: true });
    });

    it("returns the failure details instead of stopping at started", async () => {
        const before = snapshot([node("img-1", "idle")]);
        let current = snapshot([node("img-1", "loading")]);
        const pending = waitForCanvasGeneration(["img-1"], before, ["image"], {
            pollMs: 10,
            startGraceMs: 200,
            timeoutMs: 1000,
            getSnapshot: () => current,
        });
        setTimeout(() => {
            current = snapshot([node("img-1", "error", { errorDetails: "rate limited" })]);
        }, 30);
        const result = await pending;
        expect(result.failed).toBe(1);
        expect(result.results[0]).toMatchObject({ status: "failed", error: "rate limited" });
    });

    it("waits for a spawned result node when the source is already marked success", async () => {
        const before = snapshot([node("src", "idle")]);
        let current = snapshot([
            { ...node("src", "success"), type: CanvasNodeType.Text },
            node("child", "loading"),
        ]);
        const pending = waitForCanvasGeneration(["src"], before, ["image"], {
            pollMs: 10,
            startGraceMs: 200,
            timeoutMs: 1000,
            getSnapshot: () => current,
        });
        setTimeout(() => {
            current = snapshot([
                { ...node("src", "success"), type: CanvasNodeType.Text },
                node("child", "success", { content: "https://img" }),
            ]);
        }, 30);
        const result = await pending;
        expect(result.results.map((item) => item.id).sort()).toEqual(["child", "src"]);
        expect(result.results.find((item) => item.id === "child")?.status).toBe("succeeded");
    });

    it("treats finished image slots as done even if the node is still loading", async () => {
        const before = snapshot([node("img-1", "idle")]);
        const current = snapshot([
            node("img-1", "loading", {
                images: [{ id: "s1", status: "error", errorDetails: "timeout", content: "", storageKey: "", naturalWidth: 0, naturalHeight: 0, bytes: 0, mimeType: "" }],
            }),
        ]);
        const result = await waitForCanvasGeneration(["img-1"], before, ["image"], {
            pollMs: 10,
            startGraceMs: 50,
            timeoutMs: 200,
            getSnapshot: () => current,
        });
        expect(result.failed).toBe(1);
        expect(result.results[0]?.status).toBe("failed");
    });

    it("reports not started when nothing changes", async () => {
        const before = snapshot([node("img-1", "idle")]);
        const result = await waitForCanvasGeneration(["img-1"], before, ["image"], {
            pollMs: 10,
            startGraceMs: 40,
            timeoutMs: 200,
            getSnapshot: () => before,
        });
        expect(result.notStarted).toBe(true);
        expect(result.results[0]?.status).toBe("idle");
    });

    it("stops when the agent is aborted", async () => {
        const before = snapshot([node("img-1", "idle")]);
        const current = snapshot([node("img-1", "loading")]);
        const controller = new AbortController();
        const pending = waitForCanvasGeneration(["img-1"], before, ["image"], {
            pollMs: 20,
            startGraceMs: 200,
            timeoutMs: 1000,
            signal: controller.signal,
            getSnapshot: () => current,
        });
        controller.abort();
        await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    });

    it("waits for a workbench task to finish", async () => {
        let task = { id: "image-1", kind: "image" as const, status: "running" as const, createdAt: "", updatedAt: "" };
        const pending = waitForWorkbenchGeneration("image-1", "image", {
            pollMs: 10,
            startGraceMs: 200,
            timeoutMs: 1000,
            getWorkbenchTask: () => task,
        });
        setTimeout(() => {
            task = { ...task, status: "succeeded" };
        }, 30);
        const result = await pending;
        expect(result.task?.status).toBe("succeeded");
        expect(result.timedOut).toBe(false);
    });

    it("prefers the live store snapshot after generation updates nodes", () => {
        const applied = snapshot([node("img-1", "idle")]);
        const live = snapshot([node("img-1", "success", { content: "https://img" })]);
        expect(preferLiveCanvasSnapshot(applied, live)?.nodes[0]?.metadata?.status).toBe("success");
        expect(preferLiveCanvasSnapshot(snapshot([node("new", "idle")]), applied)?.nodes[0]?.id).toBe("new");
    });
});

describe("builtin tools wait for generation", () => {
    it("does not return canvas_apply_ops until run_generation finishes", async () => {
        const before = snapshot([node("img-1", "idle", { prompt: "cat" })]);
        let current = before;
        const applyOps = (ops = []) => {
            current = applyCanvasAgentOps(current, ops.filter((op) => op.type !== "run_generation"));
            current = snapshot(current.nodes.map((item) => (item.id === "img-1" ? node("img-1", "loading", { prompt: "cat" }) : item)));
            useAgentStore.getState().setCanvasContext({ snapshot: current, applyOps, undoOps: () => null, canUndo: false });
            setTimeout(() => {
                current = snapshot([node("img-1", "success", { prompt: "cat", content: "https://img" })]);
                useAgentStore.getState().setCanvasContext({ snapshot: current, applyOps, undoOps: () => null, canUndo: false });
            }, 30);
            return current;
        };
        useAgentStore.getState().setCanvasContext({ snapshot: before, applyOps, undoOps: () => null, canUndo: false });
        const result = (await runBuiltinAgentTool("canvas_apply_ops", { ops: [{ type: "run_generation", nodeId: "img-1", mode: "image" }] }, vi.fn(), {
            snapshot: before,
            applyOps,
            undoOps: () => null,
            canUndo: false,
        })) as { generation?: { succeeded: number; results: Array<{ status: string }> } };
        expect(result.generation?.succeeded).toBe(1);
        expect(result.generation?.results[0]?.status).toBe("succeeded");
        useAgentStore.getState().setCanvasContext(null);
    });

    it("waits for workbench image generation to finish", async () => {
        useWorkbenchAgentStore.setState({ imageCommand: null, tasks: [] });
        const pending = runBuiltinAgentTool("workbench_image_generate", { prompt: "cat", run: true }, vi.fn());
        await vi.waitFor(() => {
            expect(useWorkbenchAgentStore.getState().tasks[0]?.id).toBeTruthy();
        });
        const taskId = useWorkbenchAgentStore.getState().tasks[0]!.id;
        useWorkbenchAgentStore.getState().updateTask(taskId, { status: "succeeded", successCount: 1, failCount: 0 });
        const result = (await pending) as { status?: string; note?: string; ok?: boolean };
        expect(result.ok).toBe(true);
        expect(result.status).toBe("succeeded");
        expect(result.note).toMatch(/完成|finished/i);
    });
});
