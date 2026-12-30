import { useEffect, useMemo, useRef, useState } from "react";
import { App, Button, Checkbox, Input, InputNumber, Modal, Progress, Select } from "antd";
import { Clapperboard, LoaderCircle, Plus, Sparkles, Square, Trash2, Upload, Video, X } from "lucide-react";
import { nanoid } from "nanoid";
import { useTranslation } from "react-i18next";

import { splitEpisodes } from "@canvas/lib/scripts/episode-parse";
import { resolvedShotAssetImageRef, shotImageReferences } from "@canvas/lib/production/asset-variants";
import { submitShotVideo } from "@canvas/lib/production/generation";
import {
    applyUploadedPlate,
    createUploadedProductionAsset,
    fileStemName,
    isProductionImageFile,
} from "@canvas/lib/production/manual-media";
import { persistProductionImage, resolveProductionReferenceUrl } from "@canvas/lib/production/production-media";
import {
    productionClipSeconds,
    segmentVideoPrompt,
    shotReferences,
} from "@canvas/lib/production/prompts";
import {
    clampEpisodeMaxShots,
    DEFAULT_EPISODE_MAX_SHOTS,
    ensureMaxShotsByEpisode,
    episodeMaxShots,
} from "@canvas/lib/production/storyboard-shots";
import type { EditAspect, ProductionAssetKind, ProductionPanelProps, ProductionShot, VideoJob } from "@canvas/lib/production/types";
import { resolveBoundSkills } from "@canvas/lib/skill-slots/resolve";
import { useBuiltinSkillStore } from "@canvas/stores/use-builtin-skill-store";
import { useConfigStore, useEffectiveConfig } from "@canvas/stores/use-config-store";
import { useProductionStoryboardJobsStore } from "@canvas/stores/use-production-storyboard-jobs-store";
import { useSkillSlotStore } from "@canvas/stores/use-skill-slot-store";
import { ProductionImage, ProductionVideo } from "./production-media";

type StoryboardPanelProps = ProductionPanelProps & {
    scriptContent: string;
    textModel: string;
    videoModel: string;
};

function missingVideoShots(shots: ProductionShot[], videoJobs: VideoJob[], episodes?: number[]) {
    const wanted = episodes ? new Set(episodes) : null;
    return shots.filter(
        (shot) =>
            (!wanted || wanted.has(shot.episode)) &&
            shot.takes.length === 0 &&
            !videoJobs.some((job) => job.targets.some((target) => target.shotId === shot.id)),
    );
}

export function ProductionStoryboardPanel(props: StoryboardPanelProps) {
    const { t } = useTranslation();
    const { message, modal } = App.useApp();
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
    const [shotCountEditorOpen, setShotCountEditorOpen] = useState(false);
    const [shotCountDraft, setShotCountDraft] = useState<Record<string, number>>({});
    const [shotCountAll, setShotCountAll] = useState(DEFAULT_EPISODE_MAX_SHOTS);
    const [batchAutofillOpen, setBatchAutofillOpen] = useState(false);
    const [batchAutofillEpisodes, setBatchAutofillEpisodes] = useState<number[]>([]);
    const [referenceUploadKind, setReferenceUploadKind] = useState<ProductionAssetKind>("character");
    const [referenceUploadTarget, setReferenceUploadTarget] = useState("new");
    const [uploadingShotId, setUploadingShotId] = useState<string | null>(null);
    const referenceUploadInputRef = useRef<HTMLInputElement | null>(null);
    const referenceUploadShotIdRef = useRef<string | null>(null);

    const planJob = useProductionStoryboardJobsStore((state) => state.plans[props.scriptId]);
    const autofillJob = useProductionStoryboardJobsStore((state) => state.autofills[props.scriptId]);
    const videoProgress = useProductionStoryboardJobsStore((state) => state.videoProgress);
    const runStoryboardPlan = useProductionStoryboardJobsStore((state) => state.runStoryboardPlan);
    const stopStoryboardPlan = useProductionStoryboardJobsStore((state) => state.stopStoryboardPlan);
    const runVideoAutofill = useProductionStoryboardJobsStore((state) => state.runVideoAutofill);
    const stopVideoAutofill = useProductionStoryboardJobsStore((state) => state.stopVideoAutofill);
    const ensureVideoPolling = useProductionStoryboardJobsStore((state) => state.ensureVideoPolling);

    const maxShots = episodeMaxShots(props.state, episode);
    const clipSeconds = productionClipSeconds(props.videoModel);
    const planning = planJob?.status === "running";
    const autofilling = autofillJob?.status === "running";

    useEffect(() => {
        void loadSkills();
    }, [loadSkills]);

    useEffect(() => {
        if (episodes.length && !episodes.some((item) => item.number === episode)) {
            setEpisode(episodes[0]!.number);
        }
    }, [episode, episodes]);

    useEffect(() => {
        if (!episodes.length) return;
        props.update((current) => {
            const next = ensureMaxShotsByEpisode(
                current,
                episodes.map((item) => item.number),
            );
            if (!next) return current;
            return { ...current, maxShotsByEpisode: next, maxShots: current.maxShots || DEFAULT_EPISODE_MAX_SHOTS };
        });
    }, [episodes, props.update]);

    useEffect(() => {
        if ((props.state.videoJobs || []).length) ensureVideoPolling(props.scriptId, config);
    }, [config, ensureVideoPolling, props.scriptId, props.state.videoJobs]);

    const episodeShots = useMemo(
        () => props.state.shots.filter((shot) => shot.episode === episode),
        [episode, props.state.shots],
    );
    const videoJobs = props.state.videoJobs || [];
    const episodeMissing = missingVideoShots(props.state.shots, videoJobs, [episode]);
    const anyMissing = missingVideoShots(props.state.shots, videoJobs).length > 0;

    const ensureModel = (model: string) => {
        if (!model || !isAiConfigReady(config, model)) {
            openConfigDialog(true, "channels");
            message.warning(t("productionStudio.needConfig"));
            return false;
        }
        return true;
    };

    const textsByEpisode = () =>
        Object.fromEntries(episodes.map((item) => [item.number, item.text])) as Record<number, string>;

    const startPlan = async (targets: number[]) => {
        if (!ensureModel(props.textModel)) return;
        if (!targets.length) return;
        void props.flushSave?.();
        void runStoryboardPlan({
            scriptId: props.scriptId,
            episodes: targets,
            texts: textsByEpisode(),
            config,
            model: props.textModel,
            videoModel: props.videoModel,
            skills: storyboardSkills,
        }).then((result) => {
            if (result.status === "stopped") {
                message.info(t("productionStudio.storyboard.planStopped", { done: result.done }));
                return;
            }
            if (result.failed && result.done) {
                message.warning(
                    t("productionStudio.storyboard.planPartial", { done: result.done, failed: result.failed }),
                );
                return;
            }
            if (result.failed) {
                message.error(result.error || t("productionStudio.taskFailed"));
                return;
            }
            message.success(t("productionStudio.storyboard.planAllDone", { count: result.done }));
        });
        message.success(t("productionStudio.storyboard.planStarted", { count: targets.length }));
    };

    const confirmPlan = (targets: number[]) => {
        const existing = props.state.shots.filter((shot) => targets.includes(shot.episode));
        const hasVideos = existing.some((shot) => shot.takes.some((take) => take.url?.trim() || take.storageKey?.trim()));
        if (existing.length && hasVideos) {
            modal.confirm({
                title:
                    targets.length > 1
                        ? t("productionStudio.storyboard.replaceMany")
                        : t("productionStudio.storyboard.replaceOne"),
                content: t("productionStudio.storyboard.replaceHint"),
                okText: t("productionStudio.storyboard.replan"),
                cancelText: t("common.cancel"),
                onOk: () => startPlan(targets),
            });
            return;
        }
        void startPlan(targets);
    };

    const planEpisode = () => {
        const text = episodes.find((item) => item.number === episode)?.text || "";
        if (!text.trim()) {
            message.error(t("productionStudio.storyboard.emptyEpisode"));
            return;
        }
        confirmPlan([episode]);
    };

    const planAllEpisodes = () => {
        const planned = new Set(props.state.shots.map((shot) => shot.episode));
        const targets = episodes.map((item) => item.number).filter((item) => !planned.has(item));
        if (!targets.length) {
            message.info(t("productionStudio.storyboard.allPlanned"));
            return;
        }
        const empty = targets.filter((item) => !(episodes.find((row) => row.number === item)?.text || "").trim());
        if (empty.length === targets.length) {
            message.error(t("productionStudio.storyboard.emptyEpisode"));
            return;
        }
        confirmPlan(targets);
    };

    const openShotCountEditor = () => {
        const draft: Record<string, number> = {};
        for (const item of episodes) {
            draft[String(item.number)] = episodeMaxShots(props.state, item.number);
        }
        setShotCountDraft(draft);
        setShotCountAll(maxShots);
        setShotCountEditorOpen(true);
    };

    const saveShotCountEditor = () => {
        props.update((current) => {
            const next = { ...current.maxShotsByEpisode };
            for (const item of episodes) {
                const key = String(item.number);
                next[key] = clampEpisodeMaxShots(shotCountDraft[key] ?? episodeMaxShots(current, item.number));
            }
            return { ...current, maxShotsByEpisode: next };
        });
        setShotCountEditorOpen(false);
    };

    const patchShot = (id: string, patch: Partial<ProductionShot>) => {
        props.update((state) => ({
            ...state,
            shots: state.shots.map((shot) => {
                if (shot.id !== id) return shot;
                const next = { ...shot, ...patch };
                if (
                    patch.referenceAssetIds === undefined &&
                    patch.referenceManual === undefined &&
                    (patch.characters !== undefined ||
                        patch.scene !== undefined ||
                        patch.props !== undefined ||
                        patch.speaker !== undefined)
                ) {
                    next.referenceAssetIds = undefined;
                    next.referenceManual = undefined;
                    next.videoPrompt = undefined;
                }
                return next;
            }),
        }));
    };

    const bindShotAssets = (shot: ProductionShot, assetIds: string[]) => {
        patchShot(shot.id, {
            referenceAssetIds: assetIds,
            referenceManual: true,
            videoPrompt: undefined,
        });
    };

    const openReferenceUpload = (shotId: string) => {
        referenceUploadShotIdRef.current = shotId;
        const input = referenceUploadInputRef.current;
        if (!input) return;
        input.value = "";
        input.click();
    };

    const uploadShotReferenceImages = async (shotId: string, files: File[]) => {
        const images = files.filter(isProductionImageFile);
        if (!images.length) {
            message.error(t("productionStudio.storyboard.uploadNeedImage"));
            return;
        }
        const kind = referenceUploadKind;
        const targetId = referenceUploadTarget;
        setUploadingShotId(shotId);
        try {
            await props.track(`ref-upload:${shotId}`, async () => {
                const uploaded: Array<{ file: File; image: { url: string; storageKey?: string } }> = [];
                for (const file of images) {
                    uploaded.push({ file, image: await persistProductionImage(file) });
                }
                props.update((state) => {
                    const shot = state.shots.find((item) => item.id === shotId);
                    if (!shot) return state;
                    let assets = [...state.assets];
                    const bound = shotReferences([shot], assets).map((asset) => asset.id);
                    const usedNames = assets.map((asset) => asset.name);
                    for (const item of uploaded) {
                        const existing = targetId !== "new" ? assets.find((asset) => asset.id === targetId) : undefined;
                        if (existing) {
                            assets = assets.map((asset) =>
                                asset.id === existing.id ? applyUploadedPlate(asset, item.image) : asset,
                            );
                            if (!bound.includes(existing.id)) bound.push(existing.id);
                            continue;
                        }
                        const created = createUploadedProductionAsset({
                            kind,
                            name: fileStemName(item.file.name, t("productionStudio.storyboard.uploadedReference")),
                            image: item.image,
                            style: state.style,
                            usedNames,
                        });
                        usedNames.push(created.name);
                        assets.push(created);
                        bound.push(created.id);
                    }
                    const namesForKind = assets
                        .filter((asset) => bound.includes(asset.id) && asset.kind === kind)
                        .map((asset) => asset.name);
                    return {
                        ...state,
                        assets,
                        shots: state.shots.map((item) => {
                            if (item.id !== shotId) return item;
                            const next: ProductionShot = {
                                ...item,
                                referenceAssetIds: bound,
                                referenceManual: true,
                                videoPrompt: undefined,
                            };
                            if (kind === "character") {
                                const cast = [...(item.characters ?? [])];
                                for (const name of namesForKind) {
                                    if (!cast.includes(name)) cast.push(name);
                                }
                                next.characters = cast;
                            } else if (kind === "prop") {
                                const propsList = [...(item.props ?? [])];
                                for (const name of namesForKind) {
                                    if (!propsList.includes(name)) propsList.push(name);
                                }
                                next.props = propsList;
                            }
                            return next;
                        }),
                    };
                });
                message.success(t("productionStudio.storyboard.uploadedReferences", { count: images.length }));
            });
        } finally {
            setUploadingShotId(null);
            referenceUploadShotIdRef.current = null;
        }
    };

    const addClip = () => {
        const shot: ProductionShot = {
            id: nanoid(10),
            episode,
            scene: "",
            characters: [],
            prompt: "",
            subtitle: "",
            duration: clipSeconds,
            takes: [],
            trimIn: 0,
            include: true,
        };
        props.update((state) => ({
            ...state,
            shots: [...state.shots, shot].sort((a, b) => a.episode - b.episode),
        }));
    };

    const startAutofill = (targets: number[]) => {
        if (!ensureModel(props.videoModel)) return;
        const missing = missingVideoShots(props.state.shots, videoJobs, targets);
        if (!missing.length) {
            message.info(t("productionStudio.storyboard.noMissingVideos"));
            return;
        }
        void props.flushSave?.();
        void runVideoAutofill({
            scriptId: props.scriptId,
            episodes: targets,
            config,
            model: props.videoModel,
        }).then((result) => {
            if (result.status === "stopped") {
                message.info(t("productionStudio.storyboard.autofillStopped", { done: result.done, total: result.total }));
                return;
            }
            if (result.failed) {
                message.warning(
                    t("productionStudio.storyboard.autofillPartial", {
                        done: result.done,
                        total: result.total,
                        failed: result.failed,
                    }),
                );
                return;
            }
            message.success(t("productionStudio.storyboard.autofillDone", { count: result.done }));
        });
        message.success(t("productionStudio.storyboard.autofillStarted", { count: missing.length }));
    };

    const generateVideo = async (shot: ProductionShot) => {
        if (!ensureModel(props.videoModel)) return;
        if (videoJobs.some((job) => job.targets.some((target) => target.shotId === shot.id))) {
            message.info(t("productionStudio.storyboard.videoPolling"));
            return;
        }
        const imageRefs = shotImageReferences(shot, props.state.assets);
        const urls = (
            await Promise.all(
                imageRefs.map(async (asset) => {
                    const ref = resolvedShotAssetImageRef(asset, shot);
                    if (!ref.url) return "";
                    try {
                        return await resolveProductionReferenceUrl(ref.storageKey, ref.url);
                    } catch {
                        return ref.url;
                    }
                }),
            )
        ).filter(Boolean);
        if (!urls.length) {
            message.warning(t("productionStudio.storyboard.needAssetImages"));
        }
        const referenceAssetIds = shotReferences([shot], props.state.assets).map((asset) => asset.id);
        const prompt =
            shot.videoPrompt?.trim() ||
            segmentVideoPrompt({
                shots: [shot],
                references: imageRefs,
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
            ensureVideoPolling(props.scriptId, config);
            message.success(t("productionStudio.storyboard.videoSubmitted"));
        });
    };

    const jobForShot = (shotId: string) => videoJobs.find((job) => job.targets.some((target) => target.shotId === shotId));

    const assembledVideoPrompt = (shot: ProductionShot) => {
        return segmentVideoPrompt({
            shots: [shot],
            references: shotImageReferences(shot, props.state.assets),
            assets: props.state.assets,
            style: props.state.style,
            rules: props.state.videoRules || "",
            background: props.state.background || "",
            aspect: props.state.edit.aspect,
            resolution: props.state.edit.resolution,
        });
    };

    const characterOptions = props.state.assets
        .filter((asset) => asset.kind === "character")
        .map((asset) => ({ value: asset.name, label: asset.name }));
    const propOptions = props.state.assets
        .filter((asset) => asset.kind === "prop")
        .map((asset) => ({ value: asset.name, label: asset.name }));
    const uploadTargetOptions = [
        { value: "new", label: t("productionStudio.storyboard.uploadAsNew") },
        ...props.state.assets
            .filter((asset) => asset.kind === referenceUploadKind)
            .map((asset) => ({ value: asset.id, label: asset.name })),
    ];

    return (
        <div className="flex flex-col gap-3">
            <input
                ref={referenceUploadInputRef}
                type="file"
                accept="image/*,.avif,.bmp,.gif,.heic,.heif,.jpg,.jpeg,.png,.webp"
                multiple
                className="hidden"
                onChange={(event) => {
                    const shotId = referenceUploadShotIdRef.current;
                    const files = event.target.files ? [...event.target.files] : [];
                    event.target.value = "";
                    if (!shotId) return;
                    void uploadShotReferenceImages(shotId, files);
                }}
            />
            <div className="flex flex-col gap-3 rounded-2xl border border-stone-200/80 p-3 dark:border-stone-700/80">
                <div className="flex flex-wrap items-center gap-2">
                    <Select
                        className="w-36"
                        aria-label={t("productionStudio.storyboard.episode")}
                        value={episode}
                        options={(episodes.length ? episodes : [{ number: 1, title: "", text: "" }]).map((item) => ({
                            value: item.number,
                            label:
                                planning && planJob?.episodes.includes(item.number)
                                    ? t("productionStudio.storyboard.episodePlanning", { n: item.number })
                                    : t("scriptsLibrary.episodes.item", { n: item.number }),
                        }))}
                        onChange={setEpisode}
                    />
                    <span className="text-xs text-stone-500">{t("productionStudio.storyboard.shotCount")}</span>
                    <InputNumber
                        min={1}
                        max={40}
                        className="w-20"
                        value={maxShots}
                        aria-label={t("productionStudio.storyboard.shotCount")}
                        onChange={(value) =>
                            props.update((state) => ({
                                ...state,
                                maxShotsByEpisode: {
                                    ...state.maxShotsByEpisode,
                                    [String(episode)]: clampEpisodeMaxShots(value ?? DEFAULT_EPISODE_MAX_SHOTS),
                                },
                            }))
                        }
                    />
                    <Button onClick={openShotCountEditor}>{t("productionStudio.storyboard.setShotCounts")}</Button>
                    <Select
                        className="w-36"
                        value={props.state.edit.aspect}
                        aria-label={t("productionStudio.storyboard.aspect")}
                        options={[
                            { value: "16:9", label: t("productionStudio.storyboard.landscape") },
                            { value: "9:16", label: t("productionStudio.storyboard.portrait") },
                        ]}
                        onChange={(aspect: EditAspect) =>
                            props.update((state) => ({ ...state, edit: { ...state.edit, aspect } }))
                        }
                    />
                    <Select
                        className="w-28"
                        value={props.state.edit.resolution ?? "720p"}
                        aria-label={t("productionStudio.storyboard.resolution")}
                        options={[
                            { value: "720p", label: "720p" },
                            { value: "1080p", label: "1080p" },
                        ]}
                        onChange={(resolution: "720p" | "1080p") =>
                            props.update((state) => ({ ...state, edit: { ...state.edit, resolution } }))
                        }
                    />
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button
                        type="primary"
                        icon={<Sparkles className="size-3.5" />}
                        loading={planning && planJob?.currentEpisode === episode}
                        disabled={planning}
                        onClick={planEpisode}
                    >
                        {episodeShots.length ? t("productionStudio.storyboard.replan") : t("productionStudio.storyboard.plan")}
                    </Button>
                    <Button icon={<Clapperboard className="size-3.5" />} disabled={planning} onClick={planAllEpisodes}>
                        {t("productionStudio.storyboard.planAll")}
                    </Button>
                    {planning ? (
                        <Button icon={<Square className="size-3.5" />} onClick={() => stopStoryboardPlan(props.scriptId)}>
                            {t("productionStudio.storyboard.stopPlan")}
                        </Button>
                    ) : null}
                    <Button icon={<Plus className="size-3.5" />} onClick={addClip}>
                        {t("productionStudio.storyboard.addClip", { seconds: clipSeconds })}
                    </Button>
                    <Button
                        icon={<Video className="size-3.5" />}
                        loading={autofilling && Boolean(autofillJob?.episodes.includes(episode))}
                        disabled={!episodeMissing.length || autofilling}
                        onClick={() => startAutofill([episode])}
                    >
                        {t("productionStudio.storyboard.autofillEpisode")}
                    </Button>
                    <Button
                        icon={<Video className="size-3.5" />}
                        disabled={!anyMissing || autofilling}
                        onClick={() => {
                            const numbers = episodes.map((item) => item.number).filter((number) =>
                                missingVideoShots(props.state.shots, videoJobs, [number]).length,
                            );
                            setBatchAutofillEpisodes(numbers);
                            setBatchAutofillOpen(true);
                        }}
                    >
                        {t("productionStudio.storyboard.autofillBatch")}
                    </Button>
                    {autofilling ? (
                        <Button icon={<Square className="size-3.5" />} onClick={() => stopVideoAutofill(props.scriptId)}>
                            {t("productionStudio.storyboard.stopAutofill")}
                        </Button>
                    ) : null}
                </div>
                {planning ? (
                    <p className="text-xs text-stone-500">
                        {t("productionStudio.storyboard.planningProgress", {
                            done: planJob?.done || 0,
                            total: planJob?.episodes.length || 0,
                            episode: planJob?.currentEpisode || episode,
                        })}
                    </p>
                ) : null}
                {autofilling ? (
                    <p className="text-xs text-stone-500">
                        {t("productionStudio.storyboard.autofillProgress", {
                            done: autofillJob?.done || 0,
                            total: autofillJob?.total || 0,
                            failed: autofillJob?.failed || 0,
                        })}
                    </p>
                ) : null}
            </div>

            {planning && planJob?.stream ? (
                <pre className="max-h-32 overflow-auto whitespace-pre-wrap rounded-2xl border border-dashed border-stone-300 p-3 text-xs text-stone-500 dark:border-stone-600">
                    {planJob.stream}
                </pre>
            ) : null}

            <div className="space-y-3">
                {episodeShots.length ? (
                    episodeShots.map((shot, index) => {
                        const job = jobForShot(shot.id);
                        const picked = shot.picked ?? shot.takes.length - 1;
                        const take = shot.takes[picked];
                        const refs = shotReferences([shot], props.state.assets);
                        const progress = job ? Number(videoProgress[job.task.id] || props.jobProgress[job.task.id] || 0) : 0;
                        return (
                            <article
                                key={shot.id}
                                className="grid gap-3 rounded-2xl border border-stone-200/80 bg-white/70 p-3 dark:border-stone-700/80 dark:bg-stone-900/40 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]"
                            >
                                <div className="flex min-w-0 flex-col gap-2">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-stone-800 font-mono text-xs text-white dark:bg-stone-200 dark:text-stone-900">
                                            {String(index + 1).padStart(2, "0")}
                                        </span>
                                        <Input
                                            className="min-w-0 flex-1"
                                            value={shot.scene}
                                            placeholder={t("productionStudio.storyboard.scene")}
                                            onChange={(event) => patchShot(shot.id, { scene: event.target.value })}
                                        />
                                        <span className="rounded-md bg-stone-100 px-2 py-1 text-xs text-stone-500 dark:bg-stone-800">
                                            {t("productionStudio.storyboard.duration", { seconds: shot.duration })}
                                        </span>
                                        <Button
                                            danger
                                            size="small"
                                            icon={<Trash2 className="size-3.5" />}
                                            onClick={() => {
                                                props.update((state) => ({
                                                    ...state,
                                                    shots: state.shots.filter((item) => item.id !== shot.id),
                                                    videoJobs: (state.videoJobs || []).filter(
                                                        (item) => !item.targets.some((target) => target.shotId === shot.id),
                                                    ),
                                                }));
                                            }}
                                        />
                                    </div>
                                    <Select
                                        mode="tags"
                                        allowClear
                                        className="w-full"
                                        value={shot.characters}
                                        placeholder={t("productionStudio.storyboard.characters")}
                                        options={characterOptions}
                                        onChange={(characters) => patchShot(shot.id, { characters })}
                                    />
                                    <Select
                                        mode="tags"
                                        allowClear
                                        className="w-full"
                                        value={shot.props ?? []}
                                        placeholder={t("productionStudio.storyboard.props")}
                                        options={propOptions}
                                        onChange={(nextProps) => patchShot(shot.id, { props: nextProps })}
                                    />
                                    <Input.TextArea
                                        rows={3}
                                        value={shot.prompt}
                                        placeholder={t("productionStudio.storyboard.prompt")}
                                        onChange={(event) =>
                                            props.update((state) => ({
                                                ...state,
                                                shots: state.shots.map((item) =>
                                                    item.id === shot.id ? { ...item, prompt: event.target.value } : item,
                                                ),
                                            }))
                                        }
                                    />
                                    <div className="text-xs font-medium text-stone-500">{t("productionStudio.storyboard.videoPrompt")}</div>
                                    <Input.TextArea
                                        rows={6}
                                        className="font-mono text-xs"
                                        value={shot.videoPrompt?.trim() ? shot.videoPrompt : assembledVideoPrompt(shot)}
                                        onChange={(event) =>
                                            props.update((state) => ({
                                                ...state,
                                                shots: state.shots.map((item) =>
                                                    item.id === shot.id ? { ...item, videoPrompt: event.target.value } : item,
                                                ),
                                            }))
                                        }
                                    />
                                    <div className="space-y-1.5">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <div className="text-xs font-medium text-stone-500">
                                                {t("productionStudio.storyboard.references")} · {refs.length}
                                            </div>
                                            <Select
                                                size="small"
                                                className="w-24"
                                                value={referenceUploadKind}
                                                aria-label={t("productionStudio.storyboard.uploadAs")}
                                                options={[
                                                    { value: "character", label: t("productionStudio.assets.kinds.character") },
                                                    { value: "scene", label: t("productionStudio.assets.kinds.scene") },
                                                    { value: "prop", label: t("productionStudio.assets.kinds.prop") },
                                                ]}
                                                onChange={(kind: ProductionAssetKind) => {
                                                    setReferenceUploadKind(kind);
                                                    setReferenceUploadTarget("new");
                                                }}
                                            />
                                            <Select
                                                size="small"
                                                className="min-w-36"
                                                value={referenceUploadTarget}
                                                aria-label={t("productionStudio.storyboard.bindAsset")}
                                                options={uploadTargetOptions}
                                                onChange={setReferenceUploadTarget}
                                            />
                                            <Button
                                                size="small"
                                                icon={<Upload className="size-3.5" />}
                                                loading={uploadingShotId === shot.id}
                                                disabled={uploadingShotId !== null}
                                                onClick={() => openReferenceUpload(shot.id)}
                                            >
                                                {t("productionStudio.storyboard.uploadReference")}
                                            </Button>
                                        </div>
                                        <Select
                                            size="small"
                                            className="w-full"
                                            placeholder={t("productionStudio.storyboard.addReference")}
                                            value={undefined}
                                            options={props.state.assets
                                                .filter((asset) => !refs.some((item) => item.id === asset.id))
                                                .map((asset) => ({
                                                    value: asset.id,
                                                    label: `${t(`productionStudio.assets.kinds.${asset.kind}`)} · ${asset.name}`,
                                                }))}
                                            onChange={(assetId) => {
                                                const asset = props.state.assets.find((item) => item.id === assetId);
                                                if (!asset) return;
                                                const nextIds = [...refs.map((item) => item.id), asset.id];
                                                if (asset.kind === "character" && !shot.characters.includes(asset.name)) {
                                                    patchShot(shot.id, {
                                                        characters: [...shot.characters, asset.name],
                                                        referenceAssetIds: nextIds,
                                                        referenceManual: true,
                                                        videoPrompt: undefined,
                                                    });
                                                    return;
                                                }
                                                if (asset.kind === "prop" && !(shot.props ?? []).includes(asset.name)) {
                                                    patchShot(shot.id, {
                                                        props: [...(shot.props ?? []), asset.name],
                                                        referenceAssetIds: nextIds,
                                                        referenceManual: true,
                                                        videoPrompt: undefined,
                                                    });
                                                    return;
                                                }
                                                bindShotAssets(shot, nextIds);
                                            }}
                                        />
                                        <div className="flex flex-wrap gap-2">
                                            {refs.map((asset) => {
                                                const ref = resolvedShotAssetImageRef(asset, shot);
                                                return (
                                                    <div key={asset.id} className="group relative w-16">
                                                        <div className="flex h-16 items-center justify-center overflow-hidden rounded-md border border-stone-200 bg-stone-50 dark:border-stone-700 dark:bg-stone-950/40">
                                                            {ref.url ? (
                                                                <ProductionImage
                                                                    storageKey={ref.storageKey}
                                                                    url={ref.url}
                                                                    alt={asset.name}
                                                                    className="h-16 w-16"
                                                                    preview
                                                                />
                                                            ) : (
                                                                <span className="px-1 text-center text-[10px] leading-tight text-stone-400">
                                                                    {t("productionStudio.storyboard.missingSheet")}
                                                                </span>
                                                            )}
                                                        </div>
                                                        <button
                                                            type="button"
                                                            aria-label={t("productionStudio.storyboard.removeReference")}
                                                            className="absolute -right-1.5 -top-1.5 flex size-4 items-center justify-center rounded-full border border-stone-200 bg-white text-stone-500 opacity-0 shadow-sm group-hover:opacity-100 dark:border-stone-600 dark:bg-stone-900"
                                                            onClick={() =>
                                                                bindShotAssets(
                                                                    shot,
                                                                    refs.filter((item) => item.id !== asset.id).map((item) => item.id),
                                                                )
                                                            }
                                                        >
                                                            <X className="size-2.5" />
                                                        </button>
                                                        <p className="mt-0.5 truncate text-[10px] text-stone-500">{asset.name}</p>
                                                    </div>
                                                );
                                            })}
                                            {!refs.length ? (
                                                <p className="text-xs text-stone-500">{t("productionStudio.storyboard.noReferences")}</p>
                                            ) : null}
                                        </div>
                                    </div>
                                </div>
                                <div className="flex flex-col gap-2">
                                    <div className="text-xs font-medium text-stone-500">{t("productionStudio.storyboard.video")}</div>
                                    <ProductionVideo
                                        storageKey={take?.storageKey}
                                        url={take?.url}
                                        emptyLabel={t("productionStudio.storyboard.noVideo")}
                                        loading={Boolean(job)}
                                        loadingLabel={t("productionStudio.storyboard.videoPolling")}
                                    />
                                    {job ? (
                                        <div className="space-y-1">
                                            <Progress percent={progress} size="small" status="active" />
                                            <p className="text-xs text-stone-500">{t("productionStudio.storyboard.videoPollingHint")}</p>
                                        </div>
                                    ) : null}
                                    {shot.takes.length > 1 ? (
                                        <div className="flex flex-wrap gap-1.5">
                                            {shot.takes.map((_, takeIndex) => (
                                                <Button
                                                    key={`${shot.id}-${takeIndex}`}
                                                    size="small"
                                                    type={picked === takeIndex ? "primary" : "default"}
                                                    onClick={() =>
                                                        props.update((state) => ({
                                                            ...state,
                                                            shots: state.shots.map((item) =>
                                                                item.id === shot.id ? { ...item, picked: takeIndex } : item,
                                                            ),
                                                        }))
                                                    }
                                                >
                                                    {t("productionStudio.storyboard.take", { n: takeIndex + 1 })}
                                                </Button>
                                            ))}
                                        </div>
                                    ) : null}
                                    <Button
                                        type={take ? "default" : "primary"}
                                        icon={
                                            props.busy.has(`video-submit:${shot.id}`) ? (
                                                <LoaderCircle className="size-3.5 animate-spin" />
                                            ) : (
                                                <Video className="size-3.5" />
                                            )
                                        }
                                        loading={props.busy.has(`video-submit:${shot.id}`)}
                                        disabled={Boolean(job)}
                                        onClick={() => void generateVideo(shot)}
                                    >
                                        {t("productionStudio.storyboard.generateVideo")}
                                    </Button>
                                </div>
                            </article>
                        );
                    })
                ) : (
                    <p className="py-16 text-center text-sm text-stone-500">{t("productionStudio.storyboard.emptyShots")}</p>
                )}
            </div>

            <Modal
                open={shotCountEditorOpen}
                title={t("productionStudio.storyboard.setShotCountsTitle")}
                okText={t("productionStudio.save")}
                cancelText={t("common.cancel")}
                onOk={saveShotCountEditor}
                onCancel={() => setShotCountEditorOpen(false)}
            >
                <div className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm text-stone-500">{t("productionStudio.storyboard.applyAll")}</span>
                        <InputNumber
                            min={1}
                            max={40}
                            className="w-20"
                            value={shotCountAll}
                            onChange={(value) => setShotCountAll(clampEpisodeMaxShots(value ?? DEFAULT_EPISODE_MAX_SHOTS))}
                        />
                        <Button
                            onClick={() => {
                                const next: Record<string, number> = {};
                                const count = clampEpisodeMaxShots(shotCountAll);
                                for (const item of episodes) next[String(item.number)] = count;
                                setShotCountDraft(next);
                            }}
                        >
                            {t("productionStudio.storyboard.apply")}
                        </Button>
                    </div>
                    <div className="grid max-h-80 grid-cols-2 gap-2 overflow-y-auto">
                        {episodes.map((item) => (
                            <label
                                key={item.number}
                                className="flex items-center justify-between gap-2 rounded-md border border-stone-200 px-2 py-1.5 text-sm dark:border-stone-700"
                            >
                                <span>{t("scriptsLibrary.episodes.item", { n: item.number })}</span>
                                <InputNumber
                                    min={1}
                                    max={40}
                                    className="w-20"
                                    value={shotCountDraft[String(item.number)] ?? episodeMaxShots(props.state, item.number)}
                                    onChange={(value) =>
                                        setShotCountDraft((current) => ({
                                            ...current,
                                            [String(item.number)]: clampEpisodeMaxShots(value ?? DEFAULT_EPISODE_MAX_SHOTS),
                                        }))
                                    }
                                />
                            </label>
                        ))}
                    </div>
                </div>
            </Modal>

            <Modal
                open={batchAutofillOpen}
                title={t("productionStudio.storyboard.autofillBatchTitle")}
                okText={t("productionStudio.storyboard.autofillBatchStart")}
                cancelText={t("common.cancel")}
                onOk={() => {
                    startAutofill(batchAutofillEpisodes);
                    setBatchAutofillOpen(false);
                }}
                onCancel={() => setBatchAutofillOpen(false)}
            >
                <div className="flex max-h-80 flex-col gap-2 overflow-y-auto">
                    {episodes.map((item) => {
                        const missing = missingVideoShots(props.state.shots, videoJobs, [item.number]).length;
                        return (
                            <label key={item.number} className="flex items-center justify-between gap-2 text-sm">
                                <Checkbox
                                    checked={batchAutofillEpisodes.includes(item.number)}
                                    disabled={!missing}
                                    onChange={(event) =>
                                        setBatchAutofillEpisodes((current) =>
                                            event.target.checked
                                                ? [...current, item.number]
                                                : current.filter((number) => number !== item.number),
                                        )
                                    }
                                >
                                    {t("scriptsLibrary.episodes.item", { n: item.number })}
                                </Checkbox>
                                <span className="text-xs text-stone-500">
                                    {missing
                                        ? t("productionStudio.storyboard.missingClips", { count: missing })
                                        : t("productionStudio.storyboard.noMissingVideos")}
                                </span>
                            </label>
                        );
                    })}
                </div>
            </Modal>
        </div>
    );
}
