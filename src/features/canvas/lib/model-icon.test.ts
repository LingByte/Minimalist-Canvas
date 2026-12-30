import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { MODEL_ICON_NAMES, resolveModelIcon } from "./model-icon";

const icon = (model: string) => resolveModelIcon(model)?.src.match(/models\/(.+)\.svg/)?.[1];

describe("resolveModelIcon", () => {
    it.each([
        ["GPT-image-2", "openai"], ["o3-mini", "openai"], ["nano-banana-2", "nanobanana"], ["google/gemini-3-pro", "gemini"],
        ["claude-opus-5.5特价", "claude"], ["特价Seedance2.5主推低价线路", "bytedance"], ["HappyWan按秒渠道", "qwen"],
        ["wan2.6-t2v", "qwen"], ["grok-imagine-video", "grok"], ["veo-3.1", "gemini"], ["kling-v2", "kling"], ["mj_imagine", "midjourney"],
    ])("%s -> %s", (model, expected) => expect(icon(model)).toBe(expected));

    it("leaves unknown models alone", () => {
        expect(icon("超特惠专线二")).toBeUndefined();
        expect(icon("swan-1")).toBeUndefined();
    });

    it("ships every icon", () => {
        for (const name of MODEL_ICON_NAMES) expect(existsSync(`public/icons/models/${name}.svg`), name).toBe(true);
    });
});
