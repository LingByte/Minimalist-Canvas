import type { VideoGenerationTask } from "@canvas/services/api/video";

export type ProductionTab = "assets" | "storyboard" | "assemble";

export type ProductionAssetKind = "character" | "scene" | "prop";

/** Standalone image prompt written by a bound breakdown skill; used as-is when present. */
type BreakdownImagePrompt = { imagePrompt?: string };

export type BreakdownCharacter = BreakdownImagePrompt & {
    name: string;
    role: string;
    appearance: string;
    styling: string;
    voice?: string;
    episodes: number[];
};

export type BreakdownScene = BreakdownImagePrompt & {
    location: string;
    time: string;
    interior: string;
    description: string;
    lighting: string;
    episodes: number[];
};

export type BreakdownProp = BreakdownImagePrompt & {
    name: string;
    type: string;
    description: string;
    episodes: number[];
};

export type ScriptBreakdown = {
    characters: BreakdownCharacter[];
    scenes: BreakdownScene[];
    props: BreakdownProp[];
};

export type ProductionAsset = {
    id: string;
    kind: ProductionAssetKind;
    name: string;
    prompt: string;
    ratio?: string;
    voice?: string;
    candidates: string[];
    imageUrl?: string;
    adoptedImageUrl?: string;
    localAssetId?: string;
};

export type ShotTake = {
    url: string;
    storageKey: string;
    offset?: number;
    taskId?: string;
};

export type ProductionShot = {
    id: string;
    episode: number;
    scene: string;
    characters: string[];
    props?: string[];
    prompt: string;
    videoPrompt?: string;
    speaker?: string;
    subtitle: string;
    duration: number;
    referenceAssetIds?: string[];
    takes: ShotTake[];
    picked?: number;
    trimIn: number;
    trimOut?: number;
    include: boolean;
};

export type EditAspect = "9:16" | "16:9";

export type EditSettings = {
    aspect: EditAspect;
    resolution?: "720p" | "1080p";
};

export type VideoJob = {
    task: VideoGenerationTask;
    targets: { shotId: string; offset?: number }[];
    createdAt: number;
};

export type ProductionState = {
    style: string;
    background?: string;
    videoRules?: string;
    imageModel: string;
    videoModel: string;
    textModel: string;
    maxShots?: number;
    breakdown?: ScriptBreakdown;
    assets: ProductionAsset[];
    shots: ProductionShot[];
    videoJobs?: VideoJob[];
    edit: EditSettings;
    takesOrder?: "oldest-first";
    updatedAt?: string;
};

export type ProductionRecord = {
    scriptId: string;
    state: ProductionState;
    updatedAt: string;
};

export type ProductionStats = {
    assetTotal: number;
    assetReady: number;
    shotTotal: number;
    shotReady: number;
};

export type ProductionPanelProps = {
    scriptId: string;
    state: ProductionState;
    update: (recipe: (state: ProductionState) => ProductionState) => void;
    flushSave?: () => Promise<void>;
    busy: Set<string>;
    track: (key: string, task: () => Promise<void>) => Promise<void>;
    jobProgress: Record<string, number>;
};
