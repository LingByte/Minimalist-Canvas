import { create } from "zustand";

import type { BuiltinSkill } from "@canvas/lib/agent/builtin-skills";
import { resolvedShotAssetImageRef } from "@canvas/lib/production/asset-variants";
import { checkShotVideo, submitShotVideo, VideoJobError } from "@canvas/lib/production/generation";
import { patchProductionState } from "@canvas/lib/production/patch-production";
import { resolveProductionReferenceUrl } from "@canvas/lib/production/production-media";
import {
    productionClipSeconds,
    segmentVideoPrompt,
    shotReferences,
    snapshotShotReferenceIds,
} from "@canvas/lib/production/prompts";
import { getProduction } from "@canvas/lib/production/repository";
import { planEpisodeShots, replaceEpisodeShots } from "@canvas/lib/production/storyboard-plan";
import type { ProductionShot, ProductionState, ShotTake, VideoJob } from "@canvas/lib/production/types";
import type { AiConfig } from "@canvas/stores/use-config-store";
import { useProductionStore } from "@canvas/stores/use-production-store";

export type StoryboardPlanJob = {
    scriptId: string;
    status: "running" | "done" | "failed" | "stopped";
    episodes: number[];
    currentEpisode: number;
    done: number;
    failed: number;
    stream: string;
    error?: string;
    startedAt: number;
};

export type VideoAutofillJob = {
    scriptId: string;
    status: "running" | "done" | "failed" | "stopped";
    episodes: number[];
    total: number;
    done: number;
    failed: number;
    startedAt: number;
};

type PlanInput = {
    scriptId: string;
    episodes: number[];
    texts: Record<number, string>;
    config: AiConfig;
    model: string;
    videoModel?: string;
    skills?: BuiltinSkill[];
};

type AutofillInput = {
    scriptId: string;
    episodes: number[];
    config: AiConfig;
    model: string;
};

type StoryboardJobsStore = {
    plans: Record<string, StoryboardPlanJob>;
    autofills: Record<string, VideoAutofillJob>;
    videoProgress: Record<string, number>;
    runStoryboardPlan: (input: PlanInput) => Promise<StoryboardPlanJob>;
    stopStoryboardPlan: (scriptId: string) => void;
    runVideoAutofill: (input: AutofillInput) => Promise<VideoAutofillJob>;
    stopVideoAutofill: (scriptId: string) => void;
    pollVideoJobs: (scriptId: string, config: AiConfig) => Promise<void>;
    ensureVideoPolling: (scriptId: string, config: AiConfig) => void;
    isPlanning: (scriptId: string) => boolean;
    isAutofilling: (scriptId: string) => boolean;
    runningKeys: (scriptId: string) => string[];
};

const POLL_INTERVAL_MS = 2500;
const planControllers = new Map<string, AbortController>();
const autofillControllers = new Map<string, AbortController>();
const polling = new Set<string>();
const pollTimers = new Map<string, number>();
let pollConfig: AiConfig | null = null;

function isAbortError(error: unknown) {
    return Boolean(error && typeof error === "object" && (error as { name?: string }).name === "AbortError");
}

async function loadState(scriptId: string): Promise<ProductionState | null> {
    const live = useProductionStore.getState();
    if (live.scriptId === scriptId && live.state) return live.state;
    const record = await getProduction(scriptId);
    return record?.state ?? null;
}

function applyTake(state: ProductionState, shotId: string, take: ShotTake, taskId: string): ProductionState {
    return {
        ...state,
        shots: state.shots.map((item) => {
            if (item.id !== shotId) return item;
            const takes = [...item.takes, take];
            return { ...item, takes, picked: takes.length - 1, include: true };
        }),
        videoJobs: (state.videoJobs || []).filter((item) => item.task.id !== taskId),
    };
}

function stopPoller(scriptId: string) {
    const timer = pollTimers.get(scriptId);
    if (timer) window.clearInterval(timer);
    pollTimers.delete(scriptId);
}

export const useProductionStoryboardJobsStore = create<StoryboardJobsStore>((set, get) => ({
    plans: {},
    autofills: {},
    videoProgress: {},
    isPlanning: (scriptId) => get().plans[scriptId]?.status === "running",
    isAutofilling: (scriptId) => get().autofills[scriptId]?.status === "running",
    runningKeys: (scriptId) => {
        const keys: string[] = [];
        if (get().plans[scriptId]?.status === "running") keys.push(`storyboard-plan:${scriptId}`);
        if (get().autofills[scriptId]?.status === "running") keys.push(`video-autofill:${scriptId}`);
        return keys;
    },
    stopStoryboardPlan: (scriptId) => {
        planControllers.get(scriptId.trim())?.abort();
    },
    stopVideoAutofill: (scriptId) => {
        autofillControllers.get(scriptId.trim())?.abort();
    },
    ensureVideoPolling: (scriptId, config) => {
        const key = scriptId.trim();
        pollConfig = config;
        if (!key || typeof window === "undefined") return;
        if (pollTimers.has(key)) return;
        const tick = () => {
            void get().pollVideoJobs(key, pollConfig || config);
        };
        tick();
        pollTimers.set(key, window.setInterval(tick, POLL_INTERVAL_MS) as unknown as number);
    },
    runStoryboardPlan: async (input) => {
        const scriptId = input.scriptId.trim();
        if (!scriptId) throw new Error("scriptId required");
        if (get().plans[scriptId]?.status === "running") return get().plans[scriptId]!;

        planControllers.get(scriptId)?.abort();
        const controller = new AbortController();
        planControllers.set(scriptId, controller);

        const episodes = [...new Set(input.episodes.filter((item) => item > 0))].sort((a, b) => a - b);
        const job: StoryboardPlanJob = {
            scriptId,
            status: "running",
            episodes,
            currentEpisode: episodes[0] || 0,
            done: 0,
            failed: 0,
            stream: "",
            startedAt: Date.now(),
        };
        set((state) => ({ plans: { ...state.plans, [scriptId]: job } }));

        let done = 0;
        let failed = 0;
        try {
            for (const episode of episodes) {
                if (controller.signal.aborted) break;
                const text = input.texts[episode]?.trim() || "";
                set((state) => ({
                    plans: {
                        ...state.plans,
                        [scriptId]: {
                            ...(state.plans[scriptId] || job),
                            currentEpisode: episode,
                            stream: "",
                            done,
                            failed,
                        },
                    },
                }));
                if (!text) {
                    failed += 1;
                    continue;
                }
                try {
                    const live = await loadState(scriptId);
                    if (!live) throw new Error("production state missing");
                    const planned = await planEpisodeShots({
                        config: input.config,
                        model: input.model,
                        episode,
                        text,
                        state: {
                            ...live,
                            textModel: input.model,
                            videoModel: input.videoModel || live.videoModel,
                        },
                        skills: input.skills,
                        signal: controller.signal,
                        onDelta: (stream) => {
                            set((state) => ({
                                plans: {
                                    ...state.plans,
                                    [scriptId]: {
                                        ...(state.plans[scriptId] || job),
                                        stream,
                                        currentEpisode: episode,
                                    },
                                },
                            }));
                        },
                    });
                    await patchProductionState(scriptId, (state) => ({
                        ...state,
                        shots: replaceEpisodeShots(state.shots, episode, planned),
                    }));
                    done += 1;
                } catch (error) {
                    if (isAbortError(error) || controller.signal.aborted) break;
                    failed += 1;
                    set((state) => ({
                        plans: {
                            ...state.plans,
                            [scriptId]: {
                                ...(state.plans[scriptId] || job),
                                failed,
                                error: error instanceof Error ? error.message : String(error),
                            },
                        },
                    }));
                }
            }
        } catch (error) {
            if (!isAbortError(error)) throw error;
        }

        const stopped = controller.signal.aborted;
        const finished: StoryboardPlanJob = {
            ...(get().plans[scriptId] || job),
            done,
            failed,
            stream: "",
            status: stopped ? "stopped" : failed && !done ? "failed" : failed ? "failed" : "done",
        };
        set((state) => ({ plans: { ...state.plans, [scriptId]: finished } }));
        if (planControllers.get(scriptId) === controller) planControllers.delete(scriptId);
        return finished;
    },
    runVideoAutofill: async (input) => {
        const scriptId = input.scriptId.trim();
        if (!scriptId) throw new Error("scriptId required");
        if (get().autofills[scriptId]?.status === "running") return get().autofills[scriptId]!;

        autofillControllers.get(scriptId)?.abort();
        const controller = new AbortController();
        autofillControllers.set(scriptId, controller);

        const live = await loadState(scriptId);
        const wanted = new Set(input.episodes);
        const missing = (live?.shots || []).filter(
            (shot) =>
                wanted.has(shot.episode) &&
                shot.takes.length === 0 &&
                !(live?.videoJobs || []).some((job) => job.targets.some((target) => target.shotId === shot.id)),
        );
        const job: VideoAutofillJob = {
            scriptId,
            status: "running",
            episodes: [...wanted].sort((a, b) => a - b),
            total: missing.length,
            done: 0,
            failed: 0,
            startedAt: Date.now(),
        };
        set((state) => ({ autofills: { ...state.autofills, [scriptId]: job } }));
        get().ensureVideoPolling(scriptId, input.config);

        let done = 0;
        let failed = 0;
        try {
            for (const shot of missing) {
                if (controller.signal.aborted) break;
                try {
                    const state = await loadState(scriptId);
                    if (!state) throw new Error("production state missing");
                    const current = state.shots.find((item) => item.id === shot.id) ?? shot;
                    await submitMissingShotVideo({
                        scriptId,
                        shot: current,
                        state,
                        config: input.config,
                        model: input.model,
                    });
                    done += 1;
                    get().ensureVideoPolling(scriptId, input.config);
                } catch (error) {
                    if (isAbortError(error) || controller.signal.aborted) break;
                    failed += 1;
                }
                set((state) => ({
                    autofills: {
                        ...state.autofills,
                        [scriptId]: { ...(state.autofills[scriptId] || job), done, failed },
                    },
                }));
            }
        } catch (error) {
            if (!isAbortError(error)) throw error;
        }

        const finished: VideoAutofillJob = {
            ...(get().autofills[scriptId] || job),
            done,
            failed,
            status: controller.signal.aborted ? "stopped" : failed && !done ? "failed" : "done",
        };
        set((state) => ({ autofills: { ...state.autofills, [scriptId]: finished } }));
        if (autofillControllers.get(scriptId) === controller) autofillControllers.delete(scriptId);
        return finished;
    },
    pollVideoJobs: async (scriptId, config) => {
        const key = scriptId.trim();
        if (!key) return;
        const state = await loadState(key);
        const jobs = state?.videoJobs || [];
        if (!jobs.length) {
            stopPoller(key);
            return;
        }
        for (const job of jobs) {
            const taskId = job.task.id;
            if (polling.has(taskId)) continue;
            polling.add(taskId);
            try {
                const shotId = job.targets[0]?.shotId;
                const shot = state?.shots.find((item) => item.id === shotId);
                const check = await checkShotVideo(
                    config,
                    job.task,
                    job.createdAt,
                    state?.edit.aspect,
                    state?.edit.resolution,
                    {
                        title: shot ? `E${shot.episode} ${shot.scene || shot.id}`.trim() : taskId,
                        prompt: shot?.videoPrompt || shot?.prompt || "",
                    },
                );
                if (check.status === "pending") {
                    set((current) => ({
                        videoProgress: { ...current.videoProgress, [taskId]: check.progress || 0 },
                    }));
                    continue;
                }
                if (!shotId) continue;
                await patchProductionState(key, (current) => applyTake(current, shotId, check.take, taskId));
                set((current) => {
                    const next = { ...current.videoProgress };
                    delete next[taskId];
                    return { videoProgress: next };
                });
            } catch (error) {
                if (error instanceof VideoJobError) {
                    await patchProductionState(key, (current) => ({
                        ...current,
                        videoJobs: (current.videoJobs || []).filter((item) => item.task.id !== taskId),
                    }));
                    set((current) => {
                        const next = { ...current.videoProgress };
                        delete next[taskId];
                        return { videoProgress: next };
                    });
                }
            } finally {
                polling.delete(taskId);
            }
        }
    },
}));

async function submitMissingShotVideo(input: {
    scriptId: string;
    shot: ProductionShot;
    state: ProductionState;
    config: AiConfig;
    model: string;
}) {
    const refs = shotReferences([input.shot], input.state.assets);
    const urls = (
        await Promise.all(
            refs.map(async (asset) => {
                const ref = resolvedShotAssetImageRef(asset, input.shot);
                if (!ref.url) return "";
                try {
                    return await resolveProductionReferenceUrl(ref.storageKey, ref.url);
                } catch {
                    return ref.url;
                }
            }),
        )
    ).filter(Boolean);
    const referenceAssetIds = input.shot.referenceAssetIds?.length
        ? input.shot.referenceAssetIds
        : snapshotShotReferenceIds(input.shot, input.state.assets);
    const prompt =
        input.shot.videoPrompt?.trim() ||
        segmentVideoPrompt({
            shots: [input.shot],
            references: refs,
            assets: input.state.assets,
            style: input.state.style,
            rules: input.state.videoRules || "",
            background: input.state.background || "",
            aspect: input.state.edit.aspect,
            resolution: input.state.edit.resolution,
        });
    const seconds = productionClipSeconds(input.model);
    const task = await submitShotVideo({
        config: input.config,
        model: input.model,
        prompt,
        references: urls,
        seconds,
        aspect: input.state.edit.aspect,
        resolution: input.state.edit.resolution,
        logTitle: `E${input.shot.episode} ${input.shot.scene || input.shot.id}`.trim(),
    });
    const videoJob: VideoJob = {
        task,
        targets: [{ shotId: input.shot.id }],
        createdAt: Math.floor(Date.now() / 1000),
    };
    await patchProductionState(input.scriptId, (state) => ({
        ...state,
        shots: state.shots.map((item) =>
            item.id === input.shot.id ? { ...item, videoPrompt: prompt, referenceAssetIds, duration: seconds } : item,
        ),
        videoJobs: [...(state.videoJobs || []), videoJob],
    }));
}
