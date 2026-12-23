import { afterEach, describe, expect, it, vi } from "vitest";

import { formatModelCallError, runModelPlugin } from "./model-plugin";
import { buildConnectionTestConfig, CONNECTION_TEST_TIMEOUT_MS, DEFAULT_CONNECTION_PROMPT, DEFAULT_CONNECTION_PROMPTS, connectionMediaFilename, defaultConnectionPrompt, imageConnectionMedia, testModelConnection, videoConnectionMedia } from "./test-model-connection";
import { parseProviderUsage } from "@canvas/services/usage-meter";

describe("test-model-connection", () => {
    it("builds a channel config that carries the draft script", () => {
        const config = buildConnectionTestConfig({
            channel: { id: "ch1", name: "正价", baseUrl: "https://example.com", apiKey: "sk-test", apiFormat: "anthropic" },
            modelName: "claude-opus-5.5",
            capability: "text",
            script: "return messages[0].content;",
        });
        expect(config.apiFormat).toBe("anthropic");
        expect(config.channels[0]?.models[0]).toMatchObject({
            name: "claude-opus-5.5",
            capability: "text",
            script: "return messages[0].content;",
        });
        expect(config.textModel).toBe("ch1::claude-opus-5.5");
        expect(CONNECTION_TEST_TIMEOUT_MS).toBe(10 * 60_000);
        expect(DEFAULT_CONNECTION_PROMPT).toBe("你好");
        expect(DEFAULT_CONNECTION_PROMPTS.image).not.toBe("你好");
        expect(DEFAULT_CONNECTION_PROMPTS.video).not.toBe("你好");
        expect(defaultConnectionPrompt("image")).not.toBe(defaultConnectionPrompt("text"));
        expect(defaultConnectionPrompt("video")).not.toBe(defaultConnectionPrompt("text"));
        expect(defaultConnectionPrompt("image").length).toBeGreaterThan(4);
        expect(defaultConnectionPrompt("video").length).toBeGreaterThan(4);
        expect(imageConnectionMedia([{ dataUrl: "data:image/png;base64,aaa" }])).toEqual([
            { kind: "image", src: "data:image/png;base64,aaa", filename: "connection-test-1.png" },
        ]);
        expect(videoConnectionMedia({ url: "https://cdn.example.com/out.webm" })[0]?.filename).toBe("connection-test.webm");
        expect(connectionMediaFilename("video", undefined, "video/mp4")).toBe("connection-test.mp4");
        expect(connectionMediaFilename("video", undefined, "video/webm")).toBe("connection-test.webm");
    });

    it("reads plugin text and nested cache tokens", () => {
        expect(
            parseProviderUsage({
                usage: {
                    prompt_tokens: 12,
                    completion_tokens: 4,
                    prompt_tokens_details: { cached_tokens: 8 },
                },
            }),
        ).toMatchObject({
            inputTokens: 12,
            outputTokens: 4,
            cacheReadTokens: 8,
        });
        expect(
            parseProviderUsage({
                usage: {
                    input_tokens: 20,
                    output_tokens: 6,
                    cache_read_input_tokens: 10,
                    cache_creation_input_tokens: 3,
                },
            }),
        ).toMatchObject({
            inputTokens: 20,
            outputTokens: 6,
            cacheReadTokens: 10,
            cacheWriteTokens: 3,
        });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it("sends the draft script request and reports the upstream URL", async () => {
        const fetchMock = vi.fn(async () =>
            new Response(JSON.stringify({ choices: [{ message: { content: "你好，我在。" } }], usage: { prompt_tokens: 8, completion_tokens: 4 } }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            }),
        );
        vi.stubGlobal("fetch", fetchMock);
        const seen: string[] = [];
        const result = await testModelConnection({
            channel: { id: "ch1", name: "默认", baseUrl: "https://example.com", apiKey: "sk-test", apiFormat: "openai" },
            modelName: "demo-text",
            capability: "text",
            script: `const data = await request({ method: "post", url: baseUrl + "/v1/chat/completions", headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey }, data: { model, messages, stream: false } });
const text = data.choices?.[0]?.message?.content || "";
onDelta(text);
return text;`,
            prompt: "你好",
            onRequestStart: (info) => seen.push(`${info.method} ${info.url}`),
        });
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(seen).toEqual(["POST https://example.com/v1/chat/completions"]);
        expect(result.preview).toContain("你好，我在。");
        expect(result.usage).toMatchObject({ inputTokens: 8, outputTokens: 4 });
    });

    it("surfaces provider errors from a script request", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => new Response(JSON.stringify({ error: { message: "无权访问该分组" } }), { status: 403, headers: { "Content-Type": "application/json" } })),
        );
        await expect(
            runModelPlugin({
                capability: "text",
                script: `return await request({ method: "post", url: baseUrl + "/v1/chat/completions", data: { model, messages } });`,
                config: {
                    ...buildConnectionTestConfig({
                        channel: { id: "ch1", baseUrl: "https://example.com", apiKey: "sk-test", apiFormat: "openai" },
                        modelName: "demo-text",
                        capability: "text",
                        script: "return 1;",
                    }),
                    model: "demo-text",
                },
                messages: [{ role: "user", content: "你好" }],
            }),
        ).rejects.toThrow(/无权访问该分组/);
    });

    it("rewrites not implemented into a readable hint", () => {
        expect(formatModelCallError("not implemented (request id: abc123)")).toContain("/v1/chat/completions");
        expect(formatModelCallError("not implemented (request id: abc123)")).not.toContain("request id");
        expect(formatModelCallError("not implemented (request id: abc123)")).not.toContain("模型调用脚本执行失败");
    });
});
