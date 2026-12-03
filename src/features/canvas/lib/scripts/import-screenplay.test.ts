import { describe, expect, it } from "vitest";

import {
    normalizeScreenplayLineBreaks,
    previewImportedEpisodes,
    splitImportedScreenplay,
} from "./import-screenplay";

describe("import-screenplay", () => {
    it("reflows dense △ / speaker lines without existing breaks", () => {
        const dense =
            "行李箱,站在进站口。 △苏云和陈建国送她。 陈建国:妈,您到了给我打电话。 周秀珍:知道了,你回去吧。 陈建国:那家里的事—— 周秀珍:家里的事你们自己看着办,不用问我。 △陈建国还想说什么,周秀珍摆摆手。";
        const normalized = normalizeScreenplayLineBreaks(dense);
        expect(normalized).toContain("\n△苏云和陈建国送她。");
        expect(normalized).toContain("\n陈建国:妈,您到了给我打电话。");
        expect(normalized).toContain("\n周秀珍:知道了,你回去吧。");
        expect(normalized).toContain("\n△陈建国还想说什么,周秀珍摆摆手。");
        expect(normalized.split("\n").length).toBeGreaterThan(5);
    });

    it("normalizes Episode headings and splits", () => {
        const raw = `Episode 1: Opening\n△ dawn\n甲：你好\n\n<<< EP : 2 >>>\n乙：不好`;
        const { content, episodes } = splitImportedScreenplay(raw);
        expect(episodes).toHaveLength(2);
        expect(content).toContain("第1集 Opening");
        expect(content).toContain("第2集");
        expect(previewImportedEpisodes(raw)).toHaveLength(2);
    });

    it("wraps single blob as episode 1 after line-break normalize", () => {
        const { content, episodes } = splitImportedScreenplay("甲：你好。 △乙点头。");
        expect(episodes).toHaveLength(1);
        expect(content.startsWith("第1集")).toBe(true);
        expect(content).toContain("\n△乙点头。");
    });
});
