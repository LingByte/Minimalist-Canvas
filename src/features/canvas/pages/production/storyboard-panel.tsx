import { useEffect, useMemo, useRef, useState } from "react";
import { App, Button, Input, InputNumber, Progress, Select } from "antd";
import { Clapperboard, LoaderCircle, Sparkles, Video } from "lucide-react";
import { useTranslation } from "react-i18next";

import { splitEpisodes } from "@canvas/lib/scripts/episode-parse";
import { checkShotVideo, submitShotVideo, VideoJobError } from "@canvas/lib/production/generation";
import {
    productionClipSeconds,
    resolvedAssetImageUrl,
    segmentVideoPrompt,
    shotReferences,
    snapshotShotReferenceIds,
} from "@canvas/lib/production/prompts";
import { planEpisodeShots, replaceEpisodeShots } from "@canvas/lib/production/storyboard-plan";
import type { ProductionPanelProps, ProductionShot, VideoJob } from "@canvas/lib/production/types";
import { resolveBoundSkills } from "@canvas/lib/skill-slots/resolve";
import { cn } from "@canvas/lib/utils";
import { useBuiltinSkillStore } from "@canvas/stores/use-builtin-skill-store";
import { useConfigStore, useEffectiveConfig } from "@canvas/stores/use-config-store";
import { useSkillSlotStore } from "@canvas/stores/use-skill-slot-store";

type StoryboardPanelProps = ProductionPanelProps & {
    scriptContent: string;
    textModel: string;
    videoModel: string;
};

const POLL_INTERVAL_MS = 2500;

export function ProductionStoryboardPanel(props: StoryboardPanelProps) {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const config = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const skillsAll = useBuiltinSkillStore((state) => state.skills);
    const loadSkills = useBuiltinSkillStore((state) => state.load);
    const skillBindings = useSkillSlotStore((state) => state.bindings);
    const storyboardSkills = useMemo(
        () => resolveBoundSkills("storyboard", skillBindings, skillsAll),
        [skillBindings, skillsAll],
    );
    const episodes = useMemo(() => splitEpisodes(props.scriptContent), [props.scriptContent]);
    const [episode, setEpisode] = useState(episodes[0]?.number || 1);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [planStream, setPlanStream] = useState("");
    const pollingRef = useRef<Set<string>>(new Set());

    useEffect(() => {
        void loadSkills();
    }, [loadSkills]);

    useEffect(() => {
        if (episodes.length && !episodes.some((item) => item.number === episode)) {
            setEpisode(episodes[0]!.number);
        }
    }, [episode, episodes]);

    const episodeShots = useMemo(
        () => props.state.shots.filter((shot) => shot.episode === episode),
        [episode, props.state.shots],
    );
    const selected = episodeShots.find((shot) => shot.id === selectedId) || episodeShots[0] || null;
    const videoJobs = props.state.videoJobs || [];
    const videoJobIds = videoJobs.map((job) => job.task.id).join("|");

    const ensureModel = (model: string) => {
        if (!model || !isAiConfigReady(config, model)) {
            openConfigDialog(true, "channels");
            message.warning(t("productionStudio.needConfig"));
            return false;
        }
        return true;
    };

    const planEpisode = async () => {
        if (!ensureModel(props.textModel)) return;
        const text = episodes.find((item) => item.number === episode)?.text || "";
        if (!text.trim()) {
            message.error(t("productionStudio.storyboard.emptyEpisode"));
            return;
        }
        await props.track(`plan:${episode}`, async () => {
            const planned = await planEpisodeShots({
                config,
                model: props.textModel,
                episode,
                text,
                state: { ...props.state, textModel: props.textModel, videoModel: props.videoModel },
                skills: storyboardSkills,
                onDelta: setPlanStream,
            });
            props.update((state) => ({
                ...state,
                shots: replaceEpisodeShots(state.shots, episode, planned),
            }));
            setPlanStream("");
            setSelectedId(planned[0]?.id || null);
            message.success(t("productionStudio.storyboard.planned", { count: planned.length }));
        });
    };

    /** Submit only — polling runs via the effect below so the task shows under the shot. */
    const generateVideo = async (shot: ProductionShot) => {
        if (!ensureModel(props.videoModel)) return;
        if (videoJobs.some((job) => job.targets.some((target) => target.shotId === shot.id))) {
            message.info(t("productionStudio.storyboard.videoPolling"));
            return;
        }
        const refs = shotReferences([shot], props.state.assets);
        const urls = refs.map((asset) => resolvedAssetImageUrl(asset)).filter(Boolean);
        if (!urls.length) {
            message.warning(t("productionStudio.storyboard.needAssetImages"));
        }
        const referenceAssetIds = shot.referenceAssetIds?.length
            ? shot.referenceAssetIds
            : snapshotShotReferenceIds(shot, props.state.assets);
        const prompt =
            shot.videoPrompt?.trim() ||
            segmentVideoPrompt({
                shots: [shot],
                references: refs,
                assets: props.state.assets,
                style: props.state.style,
                rules: props.state.videoRules || "",
                background: props.state.background || "",
                aspect: props.state.edit.aspect,
                resolution: props.state.edit.resolution,
            });
        await props.track(`video-submit:${shot.id}`, async () => {
            const seconds = productionClipSeconds(props.videoModel);
            const logTitle = `E${shot.episode} ${shot.scene || shot.id}`.trim();
            const task = await submitShotVideo({
                config,
                model: props.videoModel,
                prompt,
                references: urls,
                seconds,
                aspect: props.state.edit.aspect,
                resolution: props.state.edit.resolution,
                logTitle,
            });
            const job: VideoJob = {
                task,
                targets: [{ shotId: shot.id }],
                createdAt: Math.floor(Date.now() / 1000),
            };
            props.update((state) => ({
                ...state,
                shots: state.shots.map((item) =>
                    item.id === shot.id
                        ? { ...item, videoPrompt: prompt, referenceAssetIds, duration: seconds }
                        : item,
                ),
                videoJobs: [...(state.videoJobs || []), job],
            }));
            void props.flushSave?.();
            message.success(t("productionStudio.storyboard.videoSubmitted"));
        });
    };

    // Poll persisted videoJobs: show progress under the shot until done/failed.
    useEffect(() => {
        if (!videoJobs.length) return;
        let cancelled = false;

        const pollOne = async (job: VideoJob) => {
            const taskId = job.task.id;
            if (pollingRef.current.has(taskId)) return;
            pollingRef.current.add(taskId);
            try {
                const shotId = job.targets[0]?.shotId;
                const shot = props.state.shots.find((item) => item.id === shotId);
                const logTitle = shot ? `E${shot.episode} ${shot.scene || shot.id}`.trim() : taskId;
                const check = await checkShotVideo(
                    config,
                    job.task,
                    job.createdAt,
                    props.state.edit.aspect,
                    props.state.edit.resolution,
                    { title: logTitle, prompt: shot?.videoPrompt || shot?.prompt || "" },
                );
                if (cancelled) return;
                if (check.status === "pending") {
                    props.jobProgress[taskId] = check.progress || 0;
                    return;
                }
                props.update((state) => ({
                    ...state,
                    shots: state.shots.map((item) => {
                        if (item.id !== shotId) return item;
                        const takes = [...item.takes, check.take];
                        return {
                            ...item,
                            takes,
                            picked: takes.length - 1,
                            include: true,
                        };
                    }),
                    videoJobs: (state.videoJobs || []).filter((item) => item.task.id !== taskId),
                }));
                void props.flushSave?.();
                message.success(t("productionStudio.storyboard.videoDone"));
            } catch (error) {
                if (cancelled) return;
                if ((error as { name?: string })?.name === "AbortError") return;
                if (error instanceof VideoJobError) {
                    props.update((state) => ({
                        ...state,
                        videoJobs: (state.videoJobs || []).filter((item) => item.task.id !== taskId),
                    }));
                    void props.flushSave?.();
                    message.error(error.message);
                    return;
                }
                // Transient network blips — keep the job and retry next tick.
            } finally {
                pollingRef.current.delete(taskId);
            }
        };

        const tick = () => {
            for (const job of videoJobs) {
                void pollOne(job);
            }
        };
        tick();
        const timer = window.setInterval(tick, POLL_INTERVAL_MS);
        return () => {
            cancelled = true;
            window.clearInterval(timer);
        };
    }, [config, videoJobIds]);

    const jobForShot = (shotId: string) => videoJobs.find((job) => job.targets.some((target) => target.shotId === shotId));

    return (
        <div className="flex h-full min-h-0 flex-col gap-3 lg:flex-row">
            <aside className="flex w-full shrink-0 flex-col gap-3 lg:w-64">
                <div className="space-y-1.5">
                    <div className="text-xs font-medium text-stone-500">{t("productionStudio.storyboard.episode")}</div>
                    <Select
                        className="w-full"
                        value={episode}
                        options={(episodes.length ? episodes : [{ number: 1, title: "", text: "" }]).map((item) => ({
                            value: item.number,
                            label: t("scriptsLibrary.episodes.item", { n: item.number }),
                        }))}
                        onChange={setEpisode}
                    />
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button
                        type="primary"
                        icon={<Sparkles className="size-3.5" />}
                        loading={props.busy.has(`plan:${episode}`)}
                        onClick={() => void planEpisode()}
                    >
                        {t("productionStudio.storyboard.plan")}
                    </Button>
                    <InputNumber
                        min={1}
                        max={40}
                        value={props.state.maxShots || 8}
                        onChange={(value) =>
                            props.update((state) => ({
                                ...state,
                                maxShots: Math.max(1, Math.min(40, Number(value) || 8)),
                            }))
                        }
                    />
                </div>
                <div className="min-h-0 flex-1 space-y-1 overflow-y-auto rounded-2xl border border-stone-200/80 p-2 dark:border-stone-700/80">
                    {episodeShots.length ? (
                        episodeShots.map((shot, index) => (
                            <button
                                key={shot.id}
                                type="button"
                                className={cn("mc-episode-nav-item", selected?.id === shot.id && "is-active")}
                                onClick={() => setSelectedId(shot.id)}
                            >
                                <Clapperboard className="size-3.5 shrink-0" />
                                <span className="min-w-0 flex-1 truncate font-medium">
                                    #{index + 1} {shot.scene || t("productionStudio.storyboard.untitledShot")}
                                </span>
                                {jobForShot(shot.id) ? (
                                    <LoaderCircle className="size-3.5 shrink-0 animate-spin opacity-70" />
                                ) : shot.takes.length ? (
                                    <span className="text-xs opacity-70">▶</span>
                                ) : null}
                            </button>
                        ))
                    ) : (
                        <p className="px-2 py-6 text-center text-xs text-stone-500">{t("productionStudio.storyboard.emptyShots")}</p>
                    )}
                </div>
            </aside>

            <div className="min-h-0 min-w-0 flex-1 overflow-y-auto rounded-2xl border border-stone-200/80 bg-white/70 p-4 dark:border-stone-700/80 dark:bg-stone-900/40">
                {props.busy.has(`plan:${episode}`) && planStream ? (
                    <pre className="mb-4 max-h-40 overflow-auto whitespace-pre-wrap rounded-xl border border-dashed border-stone-300 p-3 text-xs text-stone-500 dark:border-stone-600">
                        {planStream}
                    </pre>
                ) : null}

                {selected ? (
                    <div className="space-y-4">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                                <div className="text-lg font-semibold">{selected.scene || t("productionStudio.storyboard.untitledShot")}</div>
                                <div className="text-xs text-stone-500">
                                    {t("productionStudio.storyboard.duration", { seconds: selected.duration })}
                                    {selected.characters.length ? ` · ${selected.characters.join("、")}` : ""}
                                </div>
                            </div>
                            <Button
                                type="primary"
                                icon={
                                    props.busy.has(`video-submit:${selected.id}`) ? (
                                        <LoaderCircle className="size-3.5 animate-spin" />
                                    ) : (
                                        <Video className="size-3.5" />
                                    )
                                }
                                loading={props.busy.has(`video-submit:${selected.id}`)}
                                disabled={Boolean(jobForShot(selected.id))}
                                onClick={() => void generateVideo(selected)}
                            >
                                {t("productionStudio.storyboard.generateVideo")}
                            </Button>
                        </div>
                        <div className="space-y-1.5">
                            <div className="text-xs font-medium text-stone-500">{t("productionStudio.storyboard.scene")}</div>
                            <Input
                                value={selected.scene}
                                onChange={(event) =>
                                    props.update((state) => ({
                                        ...state,
                                        shots: state.shots.map((item) =>
                                            item.id === selected.id ? { ...item, scene: event.target.value } : item,
                                        ),
                                    }))
                                }
                            />
                        </div>
                        <div className="space-y-1.5">
                            <div className="text-xs font-medium text-stone-500">{t("productionStudio.storyboard.prompt")}</div>
                            <Input.TextArea
                                rows={10}
                                value={selected.prompt}
                                onChange={(event) =>
                                    props.update((state) => ({
                                        ...state,
                                        shots: state.shots.map((item) =>
                                            item.id === selected.id ? { ...item, prompt: event.target.value } : item,
                                        ),
                                    }))
                                }
                            />
                        </div>

                        {(() => {
                            const job = jobForShot(selected.id);
                            if (!job) return null;
                            const progress = Number(props.jobProgress[job.task.id] || 0);
                            return (
                                <div className="space-y-2 rounded-xl border border-stone-200/80 bg-stone-50/80 p-3 dark:border-stone-700/80 dark:bg-stone-950/40">
                                    <div className="flex items-center justify-between gap-2 text-sm">
                                        <span className="inline-flex items-center gap-1.5 font-medium">
                                            <LoaderCircle className="size-3.5 animate-spin" />
                                            {t("productionStudio.storyboard.videoPolling")}
                                        </span>
                                        <span className="font-mono text-xs text-stone-500">#{job.task.id}</span>
                                    </div>
                                    <Progress percent={progress} size="small" status="active" />
                                    <p className="text-xs text-stone-500">{t("productionStudio.storyboard.videoPollingHint")}</p>
                                </div>
                            );
                        })()}

                        {selected.takes[selected.picked ?? selected.takes.length - 1] ? (
                            <video
                                className="max-h-80 w-full rounded-xl bg-black"
                                src={selected.takes[selected.picked ?? selected.takes.length - 1]?.url}
                                controls
                            />
                        ) : null}
                    </div>
                ) : (
                    <p className="py-16 text-center text-sm text-stone-500">{t("productionStudio.storyboard.pickShot")}</p>
                )}
            </div>
        </div>
    );
}
