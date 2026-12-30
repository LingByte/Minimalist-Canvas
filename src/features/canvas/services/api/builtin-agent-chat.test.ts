import { afterEach, describe, expect, it, vi } from "vitest";

import type { AiConfig } from "@canvas/stores/use-config-store";

import { OUTPUT_TRUNCATED, requestBuiltinAgentChatTurn } from "./builtin-agent-chat";

// Usage metering touches durable storage; keep this test about the request contract only.
vi.mock("@canvas/services/usage-meter", () => ({
    buildUsageRequest: () => ({}),
    estimateTextTokens: () => 0,
    parseProviderUsage: () => null,
    resolveUsageRequestPath: () => "/chat/completions",
    summarizeMessagesForUsage: () => "",
    trackUsageWithTokens: vi.fn(),
}));

const BASE_URL = "https://api.example.test/v1";
const config = {
    baseUrl: BASE_URL,
    apiKey: "k",
    apiFormat: "openai",
    model: "test-model",
    textModel: "test-model",
    channels: [
        {
            id: "c",
            name: "c",
            baseUrl: BASE_URL,
            apiKey: "k",
            apiFormat: "openai",
            models: [{ name: "test-model", capability: "text" }],
        },
    ],
} as unknown as AiConfig;

const encoder = new TextEncoder();

function sseResponse(chunks: string[], status = 200) {
    let index = 0;
    return {
        ok: status >= 200 && status < 300,
        status,
        statusText: status === 200 ? "OK" : "Bad Request",
        headers: new Map<string, string>([["content-type", "text/event-stream"]]),
        body: {
            getReader: () => ({
                read: async () =>
                    index < chunks.length
                        ? { done: false, value: encoder.encode(chunks[index++]) }
                        : { done: true, value: undefined },
            }),
        },
        text: async () => "",
        json: async () => ({}),
    } as unknown as Response;
}

function errorResponse(status: number, message: string) {
    return {
        ok: false,
        status,
        statusText: "Bad Request",
        headers: new Map<string, string>(),
        body: null,
        text: async () => JSON.stringify({ error: { message } }),
        json: async () => ({ error: { message } }),
    } as unknown as Response;
}

function jsonStream(payload: Record<string, unknown>) {
    return `data: ${JSON.stringify(payload)}\n\n`;
}

const delta = (content: string) => jsonStream({ choices: [{ delta: { content }, finish_reason: null }] });
const finish = (reason: string) => jsonStream({ choices: [{ delta: {}, finish_reason: reason }] });
const DONE = "data: [DONE]\n\n";

function lastBody() {
    const calls = vi.mocked(fetch).mock.calls;
    return JSON.parse(String(calls[calls.length - 1]?.[1]?.body)) as Record<string, unknown>;
}

afterEach(() => vi.unstubAllGlobals());

describe("requestBuiltinAgentChatTurn output ceiling", () => {
    it("sends max_tokens when asked and returns streamed content", async () => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(sseResponse([delta("你好"), finish("stop"), DONE])));
        const turn = await requestBuiltinAgentChatTurn(config, [{ role: "user", content: "hi" }], [], () => {}, { maxTokens: 16384 });
        expect(turn.content).toBe("你好");
        expect(lastBody().max_tokens).toBe(16384);
    });

    it("omits max_tokens when the caller does not ask for one", async () => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(sseResponse([delta("你好"), finish("stop"), DONE])));
        await requestBuiltinAgentChatTurn(config, [{ role: "user", content: "hi" }], [], () => {});
        expect("max_tokens" in lastBody()).toBe(false);
    });

    it("falls back to the provider default when max_tokens is rejected", async () => {
        vi.stubGlobal(
            "fetch",
            vi
                .fn()
                .mockResolvedValueOnce(errorResponse(400, "max_tokens must be no more than 8192"))
                .mockResolvedValueOnce(sseResponse([delta("你好"), finish("stop"), DONE])),
        );
        const turn = await requestBuiltinAgentChatTurn(config, [{ role: "user", content: "hi" }], [], () => {}, { maxTokens: 16384 });
        expect(turn.content).toBe("你好");
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body)).max_tokens).toBe(16384);
        expect("max_tokens" in lastBody()).toBe(false);
    });

    it("surfaces unrelated 400s instead of retrying", async () => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(errorResponse(400, "model not found")));
        await expect(
            requestBuiltinAgentChatTurn(config, [{ role: "user", content: "hi" }], [], () => {}, { maxTokens: 16384 }),
        ).rejects.toThrow("model not found");
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it("reports truncated streamed output instead of handing back half a payload", async () => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(sseResponse([delta('{"outlineMd":"# 大'), finish("length")])));
        await expect(
            requestBuiltinAgentChatTurn(config, [{ role: "user", content: "hi" }], [], () => {}, { maxTokens: 16384 }),
        ).rejects.toThrow(OUTPUT_TRUNCATED);
    });

    it("reports truncated non-stream output too", async () => {
        const response = {
            ok: true,
            status: 200,
            statusText: "OK",
            headers: new Map<string, string>([["content-type", "application/json"]]),
            body: null,
            json: async () => ({ choices: [{ message: { content: "partial" }, finish_reason: "length" }] }),
        } as unknown as Response;
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
        await expect(
            requestBuiltinAgentChatTurn(config, [{ role: "user", content: "hi" }], [], () => {}, { maxTokens: 16384 }),
        ).rejects.toThrow(OUTPUT_TRUNCATED);
    });
});

describe("requestBuiltinAgentChatTurn progress", () => {
    it("reports reasoning and tool argument progress without mixing them into content", async () => {
        const call = (fn: Record<string, string>) => jsonStream({ choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: fn }] } }] });
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(sseResponse([
            jsonStream({ choices: [{ delta: { reasoning_content: "想" } }] }),
            jsonStream({ choices: [{ delta: { reasoning: "一下" } }] }),
            delta("好"),
            call({ name: "t", arguments: "{" }),
            call({ arguments: "}" }),
            DONE,
        ])));
        const onReasoning = vi.fn();
        const onToolProgress = vi.fn();
        const turn = await requestBuiltinAgentChatTurn(config, [{ role: "user", content: "hi" }], [], () => {}, { observer: { onReasoning, onToolProgress } });
        expect(turn.content).toBe("好");
        expect(onReasoning).toHaveBeenLastCalledWith("想一下");
        expect(onToolProgress).toHaveBeenLastCalledWith("t", "{}");
    });
});
