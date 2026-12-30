import { beforeEach, describe, expect, it, vi } from "vitest";

import { buildAgentNodeMentions, filterAgentNodeMentions, loadMentionImages, mentionContextBlock, toMessageMention } from "@canvas/lib/agent/agent-node-mentions";
import { runBuiltinAgentHarness } from "@canvas/lib/agent/builtin-agent-harness";
import type { CanvasAgentSnapshot } from "@canvas/lib/canvas/canvas-agent-ops";
import { agentHttpError } from "@canvas/services/api/agent-request-retry";
import { requestBuiltinAgentChatTurn } from "@canvas/services/api/builtin-agent-chat";
import type { AgentCanvasContext } from "@canvas/stores/use-agent-store";
import type { AiConfig } from "@canvas/stores/use-config-store";
import { CanvasNodeType, type CanvasNodeData } from "@canvas/types/canvas";

vi.mock("@canvas/services/api/builtin-agent-chat", () => ({ requestBuiltinAgentChatTurn: vi.fn() }));
vi.mock("@canvas/lib/agent/agent-node-mentions", async (original) => ({
    ...(await original<typeof import("@canvas/lib/agent/agent-node-mentions")>()),
    loadMentionImages: vi.fn(async () => []),
}));

const node = (id: string, type: CanvasNodeType, title: string, metadata: CanvasNodeData["metadata"] = {}): CanvasNodeData => ({ id, type, title, position: { x: 0, y: 0 }, width: 100, height: 100, metadata });
const longText = `${"剧情".repeat(500)}结尾`;
const snapshot: CanvasAgentSnapshot = {
    projectId: "p",
    title: "t",
    nodes: [
        ...Array.from({ length: 60 }, (_, i) => node(`text-${i}`, CanvasNodeType.Text, `第${i + 1}集`, { content: longText })),
        node("image-a", CanvasNodeType.Image, "角色提示词"),
        node("image-b", CanvasNodeType.Image, "角色提示词", { content: "https://x/a.png" }),
        node("script-a", CanvasNodeType.Script, "分镜"),
    ],
    connections: [{ id: "c", fromNodeId: "text-59", toNodeId: "image-a" }],
    selectedNodeIds: ["image-a"],
    viewport: { x: 0, y: 0, zoom: 1 },
};
const mentions = buildAgentNodeMentions(snapshot);
const pick = (id: string) => mentions.find((item) => item.nodeId === id)!;

describe("node mentions", () => {
    it("lists every node with unique labels and selected nodes first", () => {
        expect(mentions).toHaveLength(63);
        expect(mentions[0].nodeId).toBe("image-a");
        expect(new Set(mentions.map((item) => item.label)).size).toBe(63);
        expect(filterAgentNodeMentions(mentions, "第1集")[0].nodeId).toBe("text-0");
        expect(toMessageMention(pick("text-0"))).not.toHaveProperty("text");
    });

    it("includes full content and neighbours", () => {
        const block = mentionContextBlock([pick("text-59")], snapshot);
        expect(block).toContain(longText);
        expect(block).toContain("image-a");
    });
});

describe("harness with node mentions", () => {
    const chat = vi.mocked(requestBuiltinAgentChatTurn);
    const run = (userText: string, history: Parameters<typeof runBuiltinAgentHarness>[0]["history"] = []) =>
        runBuiltinAgentHarness({
            config: {} as AiConfig,
            history,
            userText,
            canvasReferences: [pick("image-a")],
            canvasContext: { snapshot, applyOps: vi.fn(), undoOps: vi.fn(), canUndo: false } as AgentCanvasContext,
            navigate: vi.fn(),
            handlers: { onAssistantDelta: vi.fn(), onAssistantFinalize: vi.fn(), onToolStart: vi.fn(), onToolFinish: vi.fn() },
        });
    beforeEach(() => {
        chat.mockReset().mockResolvedValue({ content: "好", toolCalls: [] });
    });

    it("sends nodes beyond the compact context and remembers earlier mentions", async () => {
        await run("看看 @角色提示词", [{ role: "user", content: "@第60集", canvasReferences: [pick("text-59")] }]);
        const [, messages, , , options] = chat.mock.calls[0];
        expect(messages[0].content).toContain('"id":"image-a"');
        expect(messages[1].content).toContain("text-59");
        expect(messages[2].content).toContain('"nodeId":"image-a"');
        expect(options?.toolChoice).toBe("auto");
    });

    it("retries without pictures when the model rejects images", async () => {
        vi.mocked(loadMentionImages).mockResolvedValueOnce([{ nodeId: "image-a", url: "data:image/jpeg;base64,AA" }]);
        let first: unknown;
        chat.mockImplementationOnce(async (_config, messages) => {
            first = messages[1].content;
            throw agentHttpError("image input is not supported", 400);
        });
        const result = await run("@角色提示词");
        expect(Array.isArray(first)).toBe(true);
        expect(typeof chat.mock.calls[1][1][1].content).toBe("string");
        expect(result.toolsDisabled).toBe(false);
    });
});
