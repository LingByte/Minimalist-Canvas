import { beforeEach, describe, expect, it, vi } from "vitest";

import { requestImageQuestion } from "@canvas/services/api/image";
import type { AiConfig } from "@canvas/stores/use-config-store";

import { runScriptBreakdown } from "./breakdown";

vi.mock("@canvas/services/api/image", () => ({ requestImageQuestion: vi.fn() }));
vi.mock("@canvas/lib/canvas/canvas-generation-helpers", () => ({ buildGenerationConfig: (config: unknown) => config }));

const ask = vi.mocked(requestImageQuestion);
const content = "第1集\nJack enters.";
const run = () => runScriptBreakdown({ content, config: {} as AiConfig, model: "m", retryDelayMs: 0 });
const ok = JSON.stringify({
    characters: [{ name: "Jack", role: "主角", appearance: "青年", styling: "夹克", episodes: [1] }],
    scenes: [],
    props: [],
});

beforeEach(() => ask.mockReset());

describe("runScriptBreakdown retry", () => {
    it("retries a failed batch and keeps the successful result", async () => {
        ask.mockRejectedValueOnce(new Error("Load failed")).mockResolvedValueOnce(ok);
        const result = await run();
        expect(ask).toHaveBeenCalledTimes(2);
        expect(result.characters[0]?.name).toBe("Jack");
    });

    it("repairs invalid JSON once before counting the batch as failed", async () => {
        ask.mockResolvedValueOnce("not json").mockResolvedValueOnce(ok);
        const result = await run();
        expect(ask).toHaveBeenCalledTimes(2);
        expect(String(ask.mock.calls[1]?.[1]?.[1]?.content || "")).toContain("只输出一个合法 JSON 对象");
        expect(result.characters[0]?.name).toBe("Jack");
    });

    it("stops after three consecutive batch failures", async () => {
        ask.mockRejectedValueOnce(new Error("Load failed"))
            .mockRejectedValueOnce(new Error("Load failed"))
            .mockRejectedValueOnce(new Error("Load failed"));
        await expect(run()).rejects.toThrow("Load failed");
        expect(ask).toHaveBeenCalledTimes(3);
    });
});
