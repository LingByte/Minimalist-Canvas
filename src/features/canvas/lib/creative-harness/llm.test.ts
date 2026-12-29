import { describe, expect, it, vi } from "vitest";

import type { AiConfig } from "@canvas/stores/use-config-store";

import { requestBuiltinAgentChatTurn } from "@canvas/services/api/builtin-agent-chat";
import { createHarnessLlm, isRetryableLlmError } from "./llm";

vi.mock("@canvas/services/api/builtin-agent-chat", () => ({ requestBuiltinAgentChatTurn: vi.fn() }));

const mocked = vi.mocked(requestBuiltinAgentChatTurn);
const config = { model: "m", textModel: "m" } as unknown as AiConfig;
const turn = (content: string) => ({ content, toolCalls: [], usage: null });

describe("createHarnessLlm", () => {
    it("retries transient transport errors with backoff and forwards maxTokens", async () => {
        mocked.mockReset();
        mocked
            .mockRejectedValueOnce(new Error("error decoding response body"))
            .mockRejectedValueOnce(new Error("Internal server error. Please retry your request. (500)"))
            .mockResolvedValueOnce(turn("ok"));
        const llm = createHarnessLlm(config, { retries: 2, baseDelayMs: 0 });
        await expect(llm({ system: "s", user: "u", maxTokens: 16384 })).resolves.toBe("ok");
        expect(mocked).toHaveBeenCalledTimes(3);
        expect(mocked.mock.calls[0][4]).toMatchObject({ maxTokens: 16384, toolChoice: "auto" });
    });

    it("gives up once the retry budget is spent", async () => {
        mocked.mockReset().mockRejectedValue(new Error("fetch failed"));
        const llm = createHarnessLlm(config, { retries: 2, baseDelayMs: 0 });
        await expect(llm({ system: "s", user: "u" })).rejects.toThrow("fetch failed");
        expect(mocked).toHaveBeenCalledTimes(3);
    });

    it("never retries truncated output, rejected input, or cancellation", async () => {
        for (const detail of ["output_truncated: stopped at the ceiling after 12000 characters", "HTTP 401 unauthorized", "action_cancelled"]) {
            mocked.mockReset().mockRejectedValue(new Error(detail));
            const llm = createHarnessLlm(config, { retries: 3, baseDelayMs: 0 });
            await expect(llm({ system: "s", user: "u" })).rejects.toThrow(detail);
            expect(mocked).toHaveBeenCalledTimes(1);
        }
    });

    it("lets a stop click interrupt the backoff", async () => {
        mocked.mockReset().mockRejectedValue(new Error("error decoding response body"));
        const controller = new AbortController();
        const llm = createHarnessLlm(config, { retries: 3, baseDelayMs: 200 });
        const pending = llm({ system: "s", user: "u", signal: controller.signal });
        await new Promise((resolve) => setTimeout(resolve, 10));
        controller.abort();
        await expect(pending).rejects.toThrow("action_cancelled");
        expect(mocked).toHaveBeenCalledTimes(1);
    });

    it("does not retry when the signal is already aborted", async () => {
        mocked.mockReset().mockRejectedValue(new Error("error decoding response body"));
        const controller = new AbortController();
        controller.abort();
        const llm = createHarnessLlm(config, { retries: 3, baseDelayMs: 0 });
        await expect(llm({ system: "s", user: "u", signal: controller.signal })).rejects.toThrow();
        expect(mocked).toHaveBeenCalledTimes(1);
    });
});

describe("isRetryableLlmError", () => {
    it("retries upstream and transport faults but not permanent ones", () => {
        for (const detail of ["error decoding response body", "Internal server error. Please retry your request. (500)", "Rate limit reached for requests", "Load failed", "当前分组上游负载已饱和，请稍后再试", "something went wrong"]) {
            expect(isRetryableLlmError(new Error(detail))).toBe(true);
        }
        for (const detail of ["output_truncated: stopped at the ceiling", "无效的令牌", "用户额度不足", "Aborted"]) {
            expect(isRetryableLlmError(new Error(detail))).toBe(false);
        }
    });

    it("retries three times by default and reports progress", async () => {
        mocked.mockReset().mockRejectedValue(new Error("Load failed"));
        const onRetry = vi.fn();
        await expect(createHarnessLlm(config, { baseDelayMs: 0, onRetry })({ system: "s", user: "u" })).rejects.toThrow("Load failed");
        expect(mocked).toHaveBeenCalledTimes(4);
        expect(onRetry.mock.calls.map(([status]) => status?.attempt ?? null)).toEqual([1, 2, 3, null]);
    });
});
