import { isLegacyProductionStyle } from "./assets-from-breakdown";
import {
    DEFAULT_STYLE,
    DEFAULT_VIDEO_RULES,
} from "./prompts";
import type { ProductionState, ProductionStats, ScriptBreakdown } from "./types";

export function emptyBreakdown(): ScriptBreakdown {
    return { characters: [], scenes: [], props: [] };
}

export function createEmptyProductionState(partial?: Partial<ProductionState>): ProductionState {
    const cleaned = Object.fromEntries(
        Object.entries(partial || {}).filter(([, value]) => value !== undefined),
    ) as Partial<ProductionState>;
    // Empty / wizard genre tags are not sheet styles — keep DEFAULT_STYLE.
    const style =
        typeof cleaned.style === "string" &&
        cleaned.style.trim() &&
        !isLegacyProductionStyle(cleaned.style)
            ? cleaned.style.trim()
            : DEFAULT_STYLE;
    return {
        background: "",
        videoRules: DEFAULT_VIDEO_RULES,
        imageModel: "",
        videoModel: "",
        textModel: "",
        maxShots: 8,
        breakdown: emptyBreakdown(),
        assets: [],
        shots: [],
        videoJobs: [],
        edit: { aspect: "9:16", resolution: "720p" },
        takesOrder: "oldest-first",
        ...cleaned,
        style,
    };
}

export function normalizeProductionState(raw: unknown): ProductionState | null {
    if (!raw || typeof raw !== "object") return null;
    const row = raw as Partial<ProductionState>;
    const base = createEmptyProductionState();
    // Keep legacy wizard tags as-is so the editor can detect them and refresh asset prompts.
    // Rewriting style here without refreshing prompts would leave cinematic sheets broken.
    return {
        ...base,
        style: typeof row.style === "string" && row.style.trim() ? row.style.trim() : base.style,
        background: typeof row.background === "string" ? row.background : base.background,
        videoRules: typeof row.videoRules === "string" ? row.videoRules : base.videoRules,
        imageModel: typeof row.imageModel === "string" ? row.imageModel : "",
        videoModel: typeof row.videoModel === "string" ? row.videoModel : "",
        textModel: typeof row.textModel === "string" ? row.textModel : "",
        maxShots: typeof row.maxShots === "number" && row.maxShots > 0 ? Math.min(40, row.maxShots) : 8,
        breakdown:
            row.breakdown && typeof row.breakdown === "object"
                ? {
                      characters: Array.isArray(row.breakdown.characters) ? row.breakdown.characters : [],
                      scenes: Array.isArray(row.breakdown.scenes) ? row.breakdown.scenes : [],
                      props: Array.isArray(row.breakdown.props) ? row.breakdown.props : [],
                  }
                : emptyBreakdown(),
        assets: Array.isArray(row.assets) ? row.assets : [],
        shots: Array.isArray(row.shots) ? row.shots : [],
        videoJobs: Array.isArray(row.videoJobs) ? row.videoJobs : [],
        edit: {
            aspect: row.edit?.aspect === "16:9" ? "16:9" : "9:16",
            resolution: row.edit?.resolution === "1080p" ? "1080p" : "720p",
        },
        takesOrder: "oldest-first",
        updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : undefined,
    };
}

export function productionStats(state: ProductionState | null | undefined): ProductionStats {
    const assets = state?.assets || [];
    const shots = state?.shots || [];
    return {
        assetTotal: assets.length,
        assetReady: assets.filter((asset) => Boolean(asset.imageUrl || asset.adoptedImageUrl)).length,
        shotTotal: shots.length,
        shotReady: shots.filter((shot) => (shot.takes?.length || 0) > 0).length,
    };
}
