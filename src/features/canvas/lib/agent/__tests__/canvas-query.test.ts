import { describe, expect, it, vi } from "vitest";

import { compactCanvasSnapshot } from "@canvas/lib/agent/builtin-agent-context";
import { builtinAgentTools, runBuiltinAgentTool } from "@canvas/lib/agent/builtin-agent-tools";
import { applyCanvasAgentOps, type CanvasAgentSnapshot } from "@canvas/lib/canvas/canvas-agent-ops";
import { CanvasNodeType, type CanvasNodeData } from "@canvas/types/canvas";

const node = (id: string, type: CanvasNodeType, title: string, metadata: CanvasNodeData["metadata"]): CanvasNodeData => ({ id, type, title, position: { x: 0, y: 0 }, width: 1, height: 1, metadata });
const snapshot: CanvasAgentSnapshot = {
    projectId: "p",
    title: "t",
    nodes: [
        ...Array.from({ length: 82 }, (_, i) => node(`t${i}`, CanvasNodeType.Text, `第${i + 1}集`, { content: "字".repeat(i ? 1000 : 40_000) })),
        ...Array.from({ length: 75 }, (_, i) => node(`i${i}`, CanvasNodeType.Image, `资产${i}`, i ? {} : { prompt: "已有", content: "https://x/y.png" })),
    ],
    connections: [],
    selectedNodeIds: ["i70"],
    viewport: { x: 0, y: 0, zoom: 1 },
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = (name: string, args: Record<string, unknown> = {}): Promise<any> =>
    runBuiltinAgentTool(name, args, vi.fn(), { snapshot, applyOps: (ops = []) => applyCanvasAgentOps(snapshot, ops), undoOps: () => null, canUndo: false });

describe("reading a large canvas", () => {
    it("pages through every node", async () => {
        const seen: string[] = [];
        let offset: number | undefined = 0;
        while (offset !== undefined) {
            const page = await call("canvas_get_state", { offset });
            seen.push(...page.nodes.map((item: { id: string }) => item.id));
            offset = page.nextOffset;
        }
        expect(seen).toHaveLength(157);
    });

    it("filters by type, query and empty prompt", async () => {
        expect((await call("canvas_get_state", { nodeType: "image", emptyPrompt: true, limit: 100 })).nodes).toHaveLength(74);
        expect((await call("canvas_get_state", { query: "资产74" })).nodes[0].id).toBe("i74");
        const [filled] = (await call("canvas_get_state", { nodeIds: ["i0"] })).nodes;
        expect(filled).toMatchObject({ hasMedia: true, prompt: "已有" });
        expect(filled.content).toBeUndefined();
    });

    it("reads the selection and full text", async () => {
        expect(builtinAgentTools(true).map((tool) => tool.function.name)).toEqual(expect.arrayContaining(["canvas_get_selection", "canvas_read_nodes"]));
        expect((await call("canvas_get_selection")).nodes.map((item: { id: string }) => item.id)).toEqual(["i70"]);
        const first = (await call("canvas_read_nodes", { nodeIds: ["t0", "nope"] }));
        expect(first.missing).toEqual(["nope"]);
        const rest = await call("canvas_read_nodes", { nodeIds: ["t0"], offset: first.nodes[0].nextOffset });
        expect(first.nodes[0].content.length + rest.nodes[0].content.length).toBe(40_000);
    });

    it("indexes the whole canvas in the overview and echoes changed nodes", async () => {
        const overview = compactCanvasSnapshot(snapshot, { overview: true });
        if (!overview.available) throw new Error("unavailable");
        expect(overview.nodes[0].id).toBe("i70");
        expect(overview.nodes.length + (overview.otherNodes?.length || 0)).toBe(157);
        const result = await call("canvas_update_node_prompts", { items: [{ nodeId: "i5", prompt: "新" }] });
        expect(result.state.nodes[0]).toMatchObject({ id: "i5", prompt: "新" });
    });
});
