import { describe, expect, it } from "vitest";

import {
    DEFAULT_EPISODE_MAX_SHOTS,
    clampEpisodeMaxShots,
    episodeMaxShots,
    migrateLegacyMaxShots,
} from "./storyboard-shots";

describe("storyboard shot counts", () => {
    it("defaults to 2 clips per episode", () => {
        expect(DEFAULT_EPISODE_MAX_SHOTS).toBe(2);
        expect(episodeMaxShots({}, 1)).toBe(2);
        expect(clampEpisodeMaxShots(0)).toBe(2);
    });

    it("prefers the per-episode count", () => {
        expect(episodeMaxShots({ maxShots: 2, maxShotsByEpisode: { "2": 5 } }, 2)).toBe(5);
        expect(episodeMaxShots({ maxShots: 2, maxShotsByEpisode: { "2": 5 } }, 1)).toBe(2);
    });

    it("migrates the old empty-project default of 8 down to 2", () => {
        expect(migrateLegacyMaxShots(8, 0, false)).toBe(2);
        expect(migrateLegacyMaxShots(8, 3, false)).toBe(8);
        expect(migrateLegacyMaxShots(undefined, 0, false)).toBe(2);
    });
});
