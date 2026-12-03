import { describe, expect, it } from "vitest";

import {
    extractMediaVideoTaskId,
    isGatewaySuccessCode,
    isVideoTaskNotFoundMessage,
    preferredVideoApiDialect,
    readGatewayFailureMessage,
    rememberVideoApiDialect,
    shouldFallbackToMediaVideoApi,
} from "./video";

describe("video media API fallback", () => {
    it("detects gateway guidance to use /media/generate", () => {
        const message =
            "Invalid URL (POST /v1/videos). 本平台不提供 OpenAI 视频格式端点（POST /v1/videos、GET /v1/videos、/v1/videos/{id}/content 等）。视频生成请使用平台异步端点：POST /v1/media/generate 提交（model 传视频模型名），GET /v1/media/status?task_id=xxx 轮询结果；部分视频模型也可用官方视频格式：POST /v1/videos/generations 提交，GET /v1/videos/{request_id} 查询。";
        expect(shouldFallbackToMediaVideoApi(message)).toBe(true);
        expect(shouldFallbackToMediaVideoApi("not found", 404)).toBe(true);
        expect(shouldFallbackToMediaVideoApi("ok", 200)).toBe(false);
    });

    it("extracts task ids from media create payloads", () => {
        expect(extractMediaVideoTaskId({ task_id: "abc" })).toBe("abc");
        expect(extractMediaVideoTaskId({ data: { id: "xyz" } })).toBe("xyz");
        expect(extractMediaVideoTaskId({ request_id: "req-1" })).toBe("req-1");
        expect(extractMediaVideoTaskId({})).toBe("");
        // Prefer nested task_id over outer request_id (trace id).
        expect(
            extractMediaVideoTaskId({
                code: 200,
                request_id: "trace-only",
                data: { task_id: 253968884 },
            }),
        ).toBe("253968884");
    });

    it("detects not-found poll messages as soft misses", () => {
        expect(isVideoTaskNotFoundMessage("request_id 不存在：253968884")).toBe(true);
        expect(isVideoTaskNotFoundMessage("余额不足")).toBe(false);
    });

    it("accepts numeric task_id envelopes from passthrough gateways", () => {
        const payload = {
            code: 200,
            data: {
                task_id: 253794082,
                task_ids: [253794082],
                任务ids: [253794082],
                对话组ID: "group_9110749_1796283861121942112_6ac10ca9",
                成功数量: 1,
            },
            msg: "任务创建成功",
        };
        expect(isGatewaySuccessCode(payload.code)).toBe(true);
        expect(extractMediaVideoTaskId(payload)).toBe("253794082");
        expect(readGatewayFailureMessage(payload)).toBe("");
    });

    it("passthroughs upstream balance errors instead of noVideoTaskId", () => {
        const payload = {
            code: 500,
            msg: "余额不足",
            data: { task_id: 253838008 },
        };
        expect(extractMediaVideoTaskId(payload)).toBe("253838008");
        expect(readGatewayFailureMessage(payload)).toBe("余额不足");
        expect(extractMediaVideoTaskId({ 任务ids: [99] })).toBe("99");
    });

    it("does not treat pending status msgs as failures during poll", () => {
        expect(
            readGatewayFailureMessage({
                status: "pending",
                progress: 12,
                msg: "任务处理中",
            }),
        ).toBe("");
        expect(
            readGatewayFailureMessage({
                code: 200,
                msg: "ok",
                data: { status: "processing", progress: 40 },
            }),
        ).toBe("");
        expect(
            readGatewayFailureMessage({
                code: 200,
                data: { status: "failed", fail_reason: "余额不足" },
            }),
        ).toBe("余额不足");
    });

    it("remembers preferred dialect per base URL", () => {
        rememberVideoApiDialect("https://example.com/v1/", "media");
        expect(preferredVideoApiDialect("https://example.com/v1")).toBe("media");
        rememberVideoApiDialect("https://example.com/v1", "openai");
        expect(preferredVideoApiDialect("https://example.com/v1/")).toBe("openai");
    });
});
