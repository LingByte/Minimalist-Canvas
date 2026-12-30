import { beforeEach, describe, expect, it, vi } from "vitest";

import { loadBundledShippedSkills } from "@canvas/lib/agent/bundled-skills-loader";
import { skillCategory } from "@canvas/lib/agent/skill-categories";
import { OVERSEAS_ASSETS_SKILL } from "@canvas/lib/agent/skill-display";
import { requestImageQuestion } from "@canvas/services/api/image";
import type { AiConfig } from "@canvas/stores/use-config-store";

import { syncAssetsFromBreakdown } from "./assets-from-breakdown";
import { runScriptBreakdown } from "./breakdown";
import { DEFAULT_STYLE } from "./prompts";

vi.mock("@canvas/services/api/image", () => ({ requestImageQuestion: vi.fn() }));
vi.mock("@canvas/lib/canvas/canvas-generation-helpers", () => ({ buildGenerationConfig: (config: unknown) => config }));

const ask = vi.mocked(requestImageQuestion);
const skill = loadBundledShippedSkills().find((item) => item.name === OVERSEAS_ASSETS_SKILL)!;
const content = [1, 2, 3].map((n) => `第${n}集\nJack enters.`).join("\n");
const run = (skills = [skill]) => runScriptBreakdown({ content, config: {} as AiConfig, model: "m", skills });
const sent = (call: number) => ask.mock.calls[call][1].map((message) => message.content);

beforeEach(() => ask.mockReset());

describe("overseas asset breakdown skill", () => {
    it("ships in the short-drama category", () => {
        expect(skill).toBeDefined();
        expect(skillCategory(skill)).toBe("short-drama");
    });

    it("sends the full skill and builds Chinese 16:9 sheet prompts", async () => {
        const imagePrompt = "full-body front character reference, a man in a denim jacket";
        ask.mockResolvedValueOnce(
            JSON.stringify({ characters: [{ name: "Jack", role: "男主", appearance: "北美", styling: "牛仔外套", voice: "青年男生，中音，利落，语速中等", imagePrompt, episodes: [1] }] }),
        ).mockResolvedValueOnce(JSON.stringify({ characters: [{ name: "Jack", episodes: [3] }, { name: "Ghost", episodes: [3] }] }));

        const result = await run();
        expect(ask).toHaveBeenCalledTimes(2);
        expect(sent(0)[0]).toContain(skill.instructions);
        expect(sent(1)[1]).toContain("牛仔外套");
        expect(result.characters).toHaveLength(1);
        expect(result.characters[0].episodes).toEqual([1, 3]);
        const prompt = syncAssetsFromBreakdown(result, [], DEFAULT_STYLE)[0].prompt;
        expect(prompt).toContain("角色设定图：Jack");
        expect(prompt).toContain("横屏16:9");
        expect(prompt).toContain("四视图定妆（一张脸部细节图加三个全身三视图）");
        expect(prompt).not.toBe(imagePrompt);
        expect(syncAssetsFromBreakdown(result, [], DEFAULT_STYLE)[0].ratio).toBe("16:9");
    });

    it("leaves the default breakdown unchanged", async () => {
        ask.mockResolvedValueOnce(JSON.stringify({ props: [{ name: "钥匙", type: "工具", description: "铜钥匙", episodes: [1] }] }));
        const result = await run([]);
        expect(ask).toHaveBeenCalledTimes(1);
        expect(sent(0)[1]).not.toContain("imagePrompt");
        expect(syncAssetsFromBreakdown(result, [], DEFAULT_STYLE)[0].prompt).toContain("道具设定图：钥匙");
    });
});
