import type { ProductionState } from "./types";

export const DEFAULT_EPISODE_MAX_SHOTS = 2;
const LEGACY_DEFAULT_MAX_SHOTS = 8;

export function clampEpisodeMaxShots(value: number | undefined, fallback = DEFAULT_EPISODE_MAX_SHOTS) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) {
        return Math.min(40, Math.max(1, fallback));
    }
    return Math.min(40, Math.max(1, Math.round(n)));
}

export function episodeMaxShots(
    state: Pick<ProductionState, "maxShots" | "maxShotsByEpisode">,
    episode: number,
) {
    const keyed = state.maxShotsByEpisode?.[String(episode)];
    if (keyed != null) return clampEpisodeMaxShots(keyed);
    return clampEpisodeMaxShots(state.maxShots ?? DEFAULT_EPISODE_MAX_SHOTS);
}

export function ensureMaxShotsByEpisode(
    state: Pick<ProductionState, "maxShots" | "maxShotsByEpisode">,
    episodes: number[],
): Record<string, number> | null {
    const next = { ...state.maxShotsByEpisode };
    let changed = false;
    for (const episode of episodes) {
        if (episode <= 0) continue;
        const key = String(episode);
        if (next[key] != null) continue;
        next[key] = episodeMaxShots(state, episode);
        changed = true;
    }
    return changed ? next : null;
}

/** Old Canvas default was 8. Empty storyboards should pick up the new default of 2. */
export function migrateLegacyMaxShots(
    maxShots: number | undefined,
    shotsLength: number,
    hasPerEpisode: boolean,
): number {
    if (typeof maxShots === "number" && maxShots > 0) {
        if (maxShots === LEGACY_DEFAULT_MAX_SHOTS && shotsLength === 0 && !hasPerEpisode) {
            return DEFAULT_EPISODE_MAX_SHOTS;
        }
        return clampEpisodeMaxShots(maxShots);
    }
    return DEFAULT_EPISODE_MAX_SHOTS;
}
