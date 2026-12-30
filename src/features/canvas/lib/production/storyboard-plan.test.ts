import { beforeEach, describe, expect, it, vi } from "vitest";

import { requestImageQuestion } from "@canvas/services/api/image";
import type { AiConfig } from "@canvas/stores/use-config-store";

import { createEmptyProductionState } from "./defaults";
import { planEpisodeShots } from "./storyboard-plan";

vi.mock("@canvas/services/api/image", () => ({ requestImageQuestion: vi.fn() }));
vi.mock("@canvas/lib/canvas/canvas-generation-helpers", () => ({ buildGenerationConfig: (config: unknown) => config }));

const ask = vi.mocked(requestImageQuestion);
const shot = (scene: string, prompt = "林昊推开门。/") => ({
    scene,
    characters: ["林昊"],
    prompt,
    duration: 30,
});

beforeEach(() => ask.mockReset());

describe("planEpisodeShots", () => {
    it("caps the plan at the per-episode shot count and retries a bad reply", async () => {
        ask.mockResolvedValueOnce("not json").mockResolvedValueOnce(
            JSON.stringify([shot("1-1 日 内 出租屋"), shot("1-2 夜 内 走廊"), shot("1-3 夜 外 巷口")]),
        );
        const planned = await planEpisodeShots({
            config: {} as AiConfig,
            model: "text",
            episode: 1,
            text: "林昊回家。",
            state: createEmptyProductionState({ maxShots: 2, maxShotsByEpisode: { "1": 2 } }),
            retryDelayMs: 0,
        });
        expect(ask).toHaveBeenCalledTimes(2);
        expect(planned).toHaveLength(2);
        expect(planned[0]?.scene).toContain("1-1");
        expect(String(ask.mock.calls[1]?.[1]?.[1]?.content || "")).toContain("不超过 2 个");
    });

    it("binds named assets that have not generated sheets yet", async () => {
        ask.mockResolvedValueOnce(
            JSON.stringify([{ ...shot("1-1 日 内 出租屋"), props: ["旧钥匙"] }]),
        );
        const planned = await planEpisodeShots({
            config: {} as AiConfig,
            model: "text",
            episode: 1,
            text: "林昊回家。",
            state: createEmptyProductionState({
                assets: [
                    { id: "char-1", kind: "character", name: "林昊", prompt: "青年", candidates: [] },
                    { id: "scene-1", kind: "scene", name: "出租屋", prompt: "小房间", candidates: [] },
                    { id: "prop-1", kind: "prop", name: "旧钥匙", prompt: "铜钥匙", candidates: [] },
                ],
            }),
            retryDelayMs: 0,
        });
        expect(planned[0]?.referenceAssetIds).toEqual(["scene-1", "char-1", "prop-1"]);
    });

    it("asks the model to number scenes with the current episode", async () => {
        ask.mockResolvedValueOnce(JSON.stringify([shot("60-1 日 内 客厅")]));
        await planEpisodeShots({
            config: {} as AiConfig,
            model: "text",
            episode: 60,
            text: "第60集",
            state: createEmptyProductionState(),
            retryDelayMs: 0,
        });
        const user = String(ask.mock.calls[0]?.[1]?.[1]?.content || "");
        expect(user).toContain("60-1");
        expect(user).toContain("不超过 2 个");
    });
});
