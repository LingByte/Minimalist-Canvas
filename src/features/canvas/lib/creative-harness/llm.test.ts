import { describe, expect, it, vi } from "vitest";

import type { AiConfig } from "@canvas/stores/use-config-store";

import { requestBuiltinAgentChatTurn } from "@canvas/services/api/builtin-agent-chat";
import { createHarnessLlm, isTransientLlmError } from "./llm";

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

describe("isTransientLlmError", () => {
    it("separates transport and capacity faults from everything else", () => {
        expect(isTransientLlmError("error decoding response body")).toBe(true);
        // reqwest via plugin-http (Anthropic path on desktop) words transport failures this way.
        expect(isTransientLlmError("error sending request for url (https://api.minimaxi.com/anthropic/v1/messages)")).toBe(true);
        expect(isTransientLlmError("Internal server error. Please retry your request. (500)")).toBe(true);
        expect(isTransientLlmError("Rate limit reached for requests")).toBe(true);
        expect(isTransientLlmError("output_truncated: stopped at the ceiling")).toBe(false);
        expect(isTransientLlmError("HTTP 400 bad request")).toBe(false);
        expect(isTransientLlmError("Aborted")).toBe(false);
    });
});
