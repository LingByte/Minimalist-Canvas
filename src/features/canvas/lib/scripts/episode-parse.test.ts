import { describe, expect, it } from "vitest";

import { highestEpisodeNumber, joinEpisodes, splitEpisodes } from "./episode-parse";

describe("episode-parse", () => {
    it("splits and joins numbered episodes", () => {
        const raw = `第1集 开场\n△ 天亮\n甲：你好\n\n第2集 冲突\n乙：不好`;
        const episodes = splitEpisodes(raw);
        expect(episodes).toHaveLength(2);
        expect(episodes[0]?.number).toBe(1);
        expect(episodes[1]?.title).toBe("冲突");
        expect(highestEpisodeNumber(raw)).toBe(2);
        expect(joinEpisodes(episodes)).toContain("第2集 冲突");
    });
});
