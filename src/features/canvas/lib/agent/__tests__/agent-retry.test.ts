import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { runBuiltinAgentHarness } from "@canvas/lib/agent/builtin-agent-harness";
import { agentHttpError, agentRetriesSpent, isRetryableAgentError } from "@canvas/services/api/agent-request-retry";
import { requestBuiltinAgentChatTurn } from "@canvas/services/api/builtin-agent-chat";
import type { AiConfig } from "@canvas/stores/use-config-store";

vi.mock("@canvas/services/api/builtin-agent-chat", () => ({ requestBuiltinAgentChatTurn: vi.fn() }));

const chat = vi.mocked(requestBuiltinAgentChatTurn);
const ok = { content: "好的", toolCalls: [] };
let handlers: Parameters<typeof runBuiltinAgentHarness>[0]["handlers"];

const run = (userText = "你好", signal?: AbortSignal) =>
    runBuiltinAgentHarness({ config: {} as AiConfig, history: [], userText, canvasContext: null, navigate: vi.fn(), handlers, signal });

async function settle<T>(pending: Promise<T>) {
    const outcome = pending.then(
        (value) => ({ value, error: undefined as unknown }),
        (error: unknown) => ({ value: undefined, error }),
    );
    await vi.advanceTimersByTimeAsync(10_000);
    return outcome;
}

beforeEach(() => {
    vi.useFakeTimers();
    chat.mockReset();
    handlers = { onAssistantDelta: vi.fn(), onAssistantFinalize: vi.fn(), onToolStart: vi.fn(), onToolFinish: vi.fn(), onRetry: vi.fn() };
});
afterEach(() => vi.useRealTimers());

describe("agent request retries", () => {
    it("recovers from upstream failures", async () => {
        chat.mockRejectedValueOnce(new TypeError("Load failed")).mockRejectedValueOnce(agentHttpError("invalid response", 502)).mockResolvedValueOnce(ok);
        const { value } = await settle(run());
        expect(value).toMatchObject({ text: "好的", toolsDisabled: false });
        expect(chat).toHaveBeenCalledTimes(3);
        expect(vi.mocked(handlers.onRetry!).mock.calls.map(([status]) => status?.attempt ?? null)).toEqual([1, 2, null]);
    });

    it("gives up after three retries", async () => {
        chat.mockRejectedValue(agentHttpError("服务异常", 500));
        const { error } = await settle(run());
        expect(chat).toHaveBeenCalledTimes(4);
        expect(agentRetriesSpent(error)).toBe(3);
    });

    it("only repeats the failed round", async () => {
        chat.mockResolvedValueOnce({ content: "", toolCalls: [{ id: "c1", name: "missing_tool", arguments: "{}" }] })
            .mockRejectedValueOnce(new Error("Load failed"))
            .mockResolvedValueOnce(ok);
        await settle(run());
        expect(handlers.onToolStart).toHaveBeenCalledTimes(1);
        expect(chat.mock.calls[2][1].at(-1)).toMatchObject({ role: "tool", tool_call_id: "c1" });
    });

    it("drops partial output before retrying", async () => {
        chat.mockImplementationOnce(async (_c, _m, _t, onDelta) => {
            onDelta("半句");
            throw new Error("Load failed");
        }).mockResolvedValueOnce(ok);
        await settle(run());
        expect(vi.mocked(handlers.onAssistantFinalize).mock.calls[0][1]).toBe("");
    });

    it("falls back at once when forced tool choice is rejected", async () => {
        chat.mockRejectedValueOnce(agentHttpError("model does not support forced tool_choice; use auto or none", 400)).mockResolvedValue(ok);
        await settle(run("创建一个节点"));
        expect(chat.mock.calls[0][4]?.toolChoice).toBe("required");
        expect(chat.mock.calls[1][4]?.toolChoice).toBe("auto");
        expect(handlers.onRetry).not.toHaveBeenCalled();
    });

    it("stops waiting when cancelled", async () => {
        const controller = new AbortController();
        chat.mockRejectedValue(new Error("Load failed"));
        const pending = run("你好", controller.signal);
        await vi.advanceTimersByTimeAsync(100);
        controller.abort();
        expect((await settle(pending)).error).toBeTruthy();
        expect(chat).toHaveBeenCalledTimes(1);
    });

    it("does not retry permanent failures", () => {
        expect(isRetryableAgentError(agentHttpError("nope", 401))).toBe(false);
        expect(isRetryableAgentError(agentHttpError("无权访问 正价 分组", 403))).toBe(false);
        expect(isRetryableAgentError(new Error("output_truncated: x"))).toBe(false);
        expect(isRetryableAgentError(agentHttpError("bad request", 400))).toBe(true);
    });
});
