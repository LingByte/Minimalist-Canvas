import { describe, expect, it } from "vitest";

import { buildEpisodeSlots, parseWritingRange, replaceEpisodeText } from "./episode-slots";

describe("episode-slots", () => {
    it("parses write ranges and marks writing / pending / done", () => {
        expect(parseWritingRange("write:3-5")).toEqual({ from: 3, to: 5 });
        expect(parseWritingRange("rewrite:2")).toEqual({ from: 2, to: 2 });

        const slots = buildEpisodeSlots({
            content: "第1集\nA\n\n第2集\nB",
            plannedTotal: 5,
            progressLabel: "write:3-4",
        });
        expect(slots.map((slot) => slot.status)).toEqual(["done", "done", "writing", "writing", "pending"]);
    });

    it("replaces episode text while keeping headings", () => {
        const next = replaceEpisodeText("第1集\n旧\n\n第2集\nB", 1, "新正文");
        expect(next).toContain("第1集\n新正文");
        expect(next).toContain("第2集\nB");
    });
});
