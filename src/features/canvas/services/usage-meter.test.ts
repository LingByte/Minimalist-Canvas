import { describe, expect, it } from "vitest";

import { parseProviderUsage } from "./usage-meter";

describe("parseProviderUsage", () => {
    it("reads OpenAI-style input, output, and cached tokens", () => {
        expect(
            parseProviderUsage({
                usage: {
                    prompt_tokens: 1200,
                    completion_tokens: 80,
                    prompt_tokens_details: { cached_tokens: 900 },
                    total_tokens: 1280,
                },
            }),
        ).toEqual({
            inputTokens: 1200,
            outputTokens: 80,
            cacheReadTokens: 900,
            cacheWriteTokens: undefined,
            totalTokens: 1280,
        });
    });

    it("reads Gemini cached content tokens", () => {
        expect(
            parseProviderUsage({
                usageMetadata: {
                    promptTokenCount: 400,
                    candidatesTokenCount: 50,
                    cachedContentTokenCount: 320,
                    totalTokenCount: 450,
                },
            }),
        ).toEqual({
            inputTokens: 400,
            outputTokens: 50,
            cacheReadTokens: 320,
            cacheWriteTokens: undefined,
            totalTokens: 450,
        });
    });
});
