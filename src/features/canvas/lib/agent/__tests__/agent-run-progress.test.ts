import { describe, expect, it, vi } from "vitest";

import { countToolItems, previewToolArgs } from "@canvas/lib/agent/agent-run-progress";
import { runBuiltinAgentHarness } from "@canvas/lib/agent/builtin-agent-harness";
import { splitInlineThinking } from "@canvas/services/api/agent-stream-progress";
import { requestBuiltinAgentChatTurn } from "@canvas/services/api/builtin-agent-chat";
import type { AiConfig } from "@canvas/stores/use-config-store";

vi.mock("@canvas/services/api/builtin-agent-chat", () => ({ requestBuiltinAgentChatTurn: vi.fn() }));

describe("agent run progress", () => {
    it("splits inline thinking", () => {
        expect(splitInlineThinking("<think>a</think>\n\nb")).toEqual({ reasoning: "a", content: "b" });
        expect(splitInlineThinking("<thi", true).content).toBe("");
        expect(splitInlineThinking("plain")).toEqual({ reasoning: "", content: "plain" });
    });

    it("counts items in partial arguments", () => {
        expect(countToolItems("canvas_update_node_prompts", '{"items":[{"nodeId":"a"},{"nodeId":')).toBe(2);
        expect(countToolItems("canvas_apply_ops", '{"ops":[{"type":"add_node","metadata":{"type":"x"}}')).toBe(1);
    });

    it("previews readable fields of partial arguments", () => {
        expect(previewToolArgs('{"items":[{"nodeId":"a","title":"门廊","prompt":"夜景\\n雨')).toBe("【门廊】\n夜景\n雨");
        expect(previewToolArgs('{"nodeIds":["a"')).toBe('{"nodeIds":["a"');
    });

    it("reports each phase of a turn", async () => {
        vi.mocked(requestBuiltinAgentChatTurn)
            .mockImplementationOnce(async (_c, _m, _t, onDelta, options) => {
                options?.observer?.onReasoning?.("思考");
                onDelta("开始");
                options?.observer?.onToolProgress?.("missing_tool", "{}");
                return { content: "开始", toolCalls: [{ id: "1", name: "missing_tool", arguments: "{}" }] };
            })
            .mockResolvedValueOnce({ content: "完", toolCalls: [] });
        const onProgress = vi.fn();
        const onReasoning = vi.fn();
        await runBuiltinAgentHarness({
            config: {} as AiConfig, history: [], userText: "你好", canvasContext: null, navigate: vi.fn(),
            handlers: { onAssistantDelta: vi.fn(), onAssistantFinalize: vi.fn(), onToolStart: vi.fn(), onToolFinish: vi.fn(), onProgress, onReasoning },
        });
        expect(onProgress.mock.calls.map(([p]) => p?.phase ?? null)).toEqual(["waiting", "reasoning", "writing", "preparing", null, "waiting", null]);
        expect(onReasoning.mock.calls.at(-1)?.slice(1)).toEqual(["思考", true]);
    });
});
