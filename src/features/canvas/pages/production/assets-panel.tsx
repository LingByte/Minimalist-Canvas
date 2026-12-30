import { useEffect, useMemo, useRef, useState } from "react";
import { App, Button, Input, Popconfirm, Segmented, Select, Spin } from "antd";
import { Images, LoaderCircle, MapPin, Package, Sparkles, Square, Trash2, Upload, User } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
    applyAssetRatio,
    countMultiVariantAssets,
    ensureAssetVariants,
    patchAssetVariant,
    pruneVariantCandidates,
    removeVariantCandidate,
    resolvedVariantImageUrl,
    selectedVariant,
    variantDrawOrder,
    variantReferenceUrl,
} from "@canvas/lib/production/asset-variants";
import { listMissingAssetPlates } from "@canvas/lib/production/asset-image-batch";
import { syncAssetsFromBreakdown } from "@canvas/lib/production/assets-from-breakdown";
import { runScriptBreakdown } from "@canvas/lib/production/breakdown";
import { applyUploadedPlate, isProductionImageFile } from "@canvas/lib/production/manual-media";
import { candidateStorageKey, persistProductionImage, variantImageStorageKey } from "@canvas/lib/production/production-media";
import { ASSET_RATIOS, DEFAULT_ASSET_RATIO } from "@canvas/lib/production/prompts";
import type { ProductionAsset, ProductionAssetKind, ProductionAssetVariant, ProductionPanelProps } from "@canvas/lib/production/types";
import { resolveBoundSkills } from "@canvas/lib/skill-slots/resolve";
import { cn } from "@canvas/lib/utils";
import { useAssetStore } from "@canvas/stores/use-asset-store";
import { useBuiltinSkillStore } from "@canvas/stores/use-builtin-skill-store";
import { useConfigStore, useEffectiveConfig } from "@canvas/stores/use-config-store";
import { useProductionJobsStore } from "@canvas/stores/use-production-jobs-store";
import { useProductionStore } from "@canvas/stores/use-production-store";
import { useSkillSlotStore } from "@canvas/stores/use-skill-slot-store";
import { ProductionImage } from "./production-media";

const KINDS = ["character", "scene", "prop"] as const satisfies readonly ProductionAssetKind[];

const KIND_ICON = {
    character: User,
    scene: MapPin,
    prop: Package,
} as const;

type AssetsPanelProps = ProductionPanelProps & {
    scriptContent: string;
    textModel: string;
    imageModel: string;
};

function AssetListThumb(props: { storageKey?: string; url?: string; name: string }) {
    return (
        <span className="size-8 shrink-0 overflow-hidden rounded-md bg-stone-100 dark:bg-stone-800">
            <ProductionImage storageKey={props.storageKey} url={props.url} alt={props.name} className="size-8" preview={false} compact />
        </span>
    );
}

export function ProductionAssetsPanel(props: AssetsPanelProps) {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const config = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const addAsset = useAssetStore((state) => state.addAsset);
    const skillsAll = useBuiltinSkillStore((state) => state.skills);
    const loadSkills = useBuiltinSkillStore((state) => state.load);
    const skillBindings = useSkillSlotStore((state) => state.bindings);
    const enqueueAssetImage = useProductionJobsStore((state) => state.enqueueAssetImage);
    const runAssetImageBatch = useProductionJobsStore((state) => state.runAssetImageBatch);
    const stopAssetImageBatch = useProductionJobsStore((state) => state.stopAssetImageBatch);
    const isAssetImageRunning = useProductionJobsStore((state) => state.isAssetImageRunning);
    const imageBatch = useProductionJobsStore((state) => state.batches[props.scriptId]);
    const breakdownSkills = useMemo(
        () => resolveBoundSkills("asset.breakdown", skillBindings, skillsAll),
        [skillBindings, skillsAll],
    );

    useEffect(() => {
        void loadSkills();
    }, [loadSkills]);

    const [kind, setKind] = useState<ProductionAssetKind>("character");
    const [uploading, setUploading] = useState(false);
    const uploadInputRef = useRef<HTMLInputElement | null>(null);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [stream, setStream] = useState("");
    const [breakdownNote, setBreakdownNote] = useState("");

    const kindCounts = useMemo(() => {
        const counts = { character: 0, scene: 0, prop: 0 };
        for (const asset of props.state.assets) {
            if (asset.kind in counts) counts[asset.kind] += 1;
        }
        return counts;
    }, [props.state.assets]);
    const assets = useMemo(
        () => props.state.assets.filter((asset) => asset.kind === kind),
        [kind, props.state.assets],
    );
    const selected = assets.find((asset) => asset.id === selectedId) || assets[0] || null;
    const selectedLive = selected ? ensureAssetVariants(selected) : null;
    const selectedPlate = selectedLive ? selectedVariant(selectedLive) : undefined;
    const breakdown = props.state.breakdown;
    const foundCounts = {
        characters: breakdown?.characters.length ?? 0,
        scenes: breakdown?.scenes.length ?? 0,
        props: breakdown?.props.length ?? 0,
    };
    const multi = countMultiVariantAssets(props.state.assets);

    const ensureModels = (need: "text" | "image") => {
        const model = need === "text" ? props.textModel : props.imageModel;
        if (!model || !isAiConfigReady(config, model)) {
            openConfigDialog(true, "channels");
            message.warning(t("productionStudio.needConfig"));
            return false;
        }
        return true;
    };

    const runBreakdown = async () => {
        if (!ensureModels("text")) return;
        if (!props.scriptContent.trim()) {
            message.error(t("productionStudio.assets.emptyScript"));
            return;
        }
        setBreakdownNote(t("productionStudio.assets.breakingDown"));
        await props.track("breakdown", async () => {
            const result = await runScriptBreakdown({
                content: props.scriptContent,
                config,
                model: props.textModel,
                skills: breakdownSkills,
                onStream: setStream,
                onProgress: (label) => {
                    const retry = /^breakdown-retry:(\d+)-(\d+):(\d+)$/.exec(label);
                    const batch = /^breakdown:(\d+)-(\d+)$/.exec(label);
                    if (retry) {
                        setBreakdownNote(
                            t("productionStudio.assets.breakdownRetry", {
                                from: retry[1],
                                to: retry[2],
                                attempt: retry[3],
                            }),
                        );
                        return;
                    }
                    if (batch) {
                        setBreakdownNote(
                            t("productionStudio.assets.breakdownBatch", { from: batch[1], to: batch[2] }),
                        );
                    }
                },
                onPartial: (partial) => {
                    props.update((state) => ({
                        ...state,
                        breakdown: partial,
                        assets: syncAssetsFromBreakdown(partial, state.assets, state.style),
                    }));
                },
            });
            props.update((state) => ({
                ...state,
                breakdown: result,
                assets: syncAssetsFromBreakdown(result, state.assets, state.style),
            }));
            setStream("");
            setBreakdownNote("");
            message.success(t("productionStudio.assets.breakdownDone"));
        });
        setBreakdownNote("");
    };

    const generatePlate = (asset: ProductionAsset, variant: ProductionAssetVariant) => {
        if (!ensureModels("image")) return;
        const live = ensureAssetVariants(asset);
        if (isAssetImageRunning(props.scriptId, live.id, variant.id)) return;
        const needsRef = variant.slot === "night" || variant.slot === "outfit_b";
        if (needsRef && !variantReferenceUrl(live, variant)) {
            message.warning(
                variant.slot === "night"
                    ? t("productionStudio.assets.needDayPlate")
                    : t("productionStudio.assets.needOutfitA"),
            );
            return;
        }
        message.info(t("productionStudio.assets.imageStarted"));
        void enqueueAssetImage({
            scriptId: props.scriptId,
            asset: live,
            variant,
            config,
            model: props.imageModel,
        })
            .then(() => {
                message.success(t("productionStudio.assets.imageDone", { name: `${live.name} · ${variant.label}` }));
            })
            .catch((error) => {
                if ((error as { name?: string })?.name === "AbortError") return;
                message.error(error instanceof Error ? error.message : t("productionStudio.taskFailed"));
            });
    };

    const generateReadyPlates = (asset: ProductionAsset) => {
        if (!ensureModels("image")) return;
        void (async () => {
            for (const slotOrder of variantDrawOrder(ensureAssetVariants(asset))) {
                const latest =
                    useProductionStore.getState().state?.assets.find((item) => item.id === asset.id) ?? asset;
                const live = ensureAssetVariants(latest);
                const variant = live.variants?.find((item) => item.id === slotOrder.id) ?? slotOrder;
                const needsRef = variant.slot === "night" || variant.slot === "outfit_b";
                if (needsRef && !variantReferenceUrl(live, variant)) continue;
                if (isAssetImageRunning(props.scriptId, live.id, variant.id)) continue;
                try {
                    await enqueueAssetImage({
                        scriptId: props.scriptId,
                        asset: live,
                        variant,
                        config,
                        model: props.imageModel,
                    });
                } catch (error) {
                    if ((error as { name?: string })?.name === "AbortError") return;
                    message.error(error instanceof Error ? error.message : t("productionStudio.taskFailed"));
                    return;
                }
            }
        })();
    };

    const adopt = async (asset: ProductionAsset, variant: ProductionAssetVariant, url: string) => {
        const storageKey = candidateStorageKey(variant, url) || variantImageStorageKey(variant);
        props.update((state) => ({
            ...state,
            assets: state.assets.map((item) =>
                item.id === asset.id
                    ? patchAssetVariant(item, variant.id, {
                          imageUrl: url,
                          adoptedImageUrl: url,
                          imageStorageKey: storageKey,
                          adoptedStorageKey: storageKey,
                      })
                    : item,
            ),
        }));
        try {
            const id = addAsset({
                kind: "image",
                title: `${asset.name} · ${variant.label}`,
                coverUrl: url,
                tags: ["production", asset.kind],
                note: variant.prompt || asset.prompt,
                source: "production",
                data: { dataUrl: url, width: 0, height: 0, bytes: 0, mimeType: "image/png", storageKey },
            });
            props.update((state) => ({
                ...state,
                assets: state.assets.map((item) =>
                    item.id === asset.id ? patchAssetVariant(item, variant.id, { localAssetId: id }) : item,
                ),
            }));
            message.success(t("productionStudio.assets.adopted"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("productionStudio.assets.adoptFailed"));
        }
    };

    const busyBreakdown = props.busy.has("breakdown");
    const batchRunning = imageBatch?.status === "running";
    const missingPlates = listMissingAssetPlates(props.state.assets);
    const plates = selectedLive ? variantDrawOrder(selectedLive) : [];
    const multiPlate = plates.length >= 2;
    const activeCandidates = selectedPlate
        ? selectedPlate.candidates.length
            ? selectedPlate.candidates
            : selectedPlate.imageUrl
              ? [selectedPlate.imageUrl]
              : []
        : [];
    const drawingSelected = Boolean(selected && isAssetImageRunning(props.scriptId, selected.id));
    const selectedSrc = selectedPlate ? resolvedVariantImageUrl(selectedPlate) : "";
    const selectedSrcKey = selectedPlate ? variantImageStorageKey(selectedPlate) : undefined;

    const uploadPlateImages = (asset: ProductionAsset, variant: ProductionAssetVariant, files: File[]) => {
        const images = files.filter(isProductionImageFile);
        if (!images.length) {
            message.error(t("productionStudio.assets.uploadNeedImage"));
            return;
        }
        setUploading(true);
        void props
            .track(`upload:${asset.id}`, async () => {
                let next = asset;
                for (const file of images) {
                    const uploaded = await persistProductionImage(file);
                    next = applyUploadedPlate(next, uploaded, variant.id);
                }
                props.update((state) => ({
                    ...state,
                    assets: state.assets.map((item) => (item.id === asset.id ? next : item)),
                }));
                message.success(
                    images.length === 1
                        ? t("productionStudio.assets.imageUploaded")
                        : t("productionStudio.assets.imagesUploaded", { count: images.length }),
                );
            })
            .finally(() => setUploading(false));
    };

    const runDrawAll = () => {
        if (!ensureModels("image")) return;
        if (batchRunning) return;
        if (!props.state.assets.length) {
            message.warning(t("productionStudio.assets.emptyKind"));
            return;
        }
        if (!missingPlates.length) {
            message.info(t("productionStudio.assets.allImagesReady"));
            return;
        }
        message.info(t("productionStudio.assets.drawAllStarted", { count: missingPlates.length }));
        void runAssetImageBatch({
            scriptId: props.scriptId,
            config,
            model: props.imageModel,
        })
            .then((result) => {
                if (result.status === "stopped") {
                    message.info(t("productionStudio.assets.drawAllStopped", { done: result.done, total: result.total }));
                    return;
                }
                if (result.status === "done") {
                    message.success(t("productionStudio.assets.drawAllDone", { count: result.done }));
                    return;
                }
                message.warning(
                    t("productionStudio.assets.drawAllPartial", {
                        done: result.done,
                        failed: result.failed,
                        total: result.total,
                    }),
                );
            })
            .catch((error) => {
                message.error(error instanceof Error ? error.message : t("productionStudio.taskFailed"));
            });
    };

    return (
        <div className="flex h-full min-h-0 flex-col gap-3 lg:flex-row">
            <aside className="flex w-full shrink-0 flex-col gap-3 lg:w-72">
                <div className="flex flex-wrap gap-2">
                    <Button type="primary" icon={<Sparkles className="size-3.5" />} loading={busyBreakdown} onClick={() => void runBreakdown()}>
                        {t("productionStudio.assets.runBreakdown")}
                    </Button>
                    <Button
                        icon={<Images className="size-3.5" />}
                        loading={batchRunning}
                        disabled={busyBreakdown || !props.state.assets.length}
                        onClick={runDrawAll}
                    >
                        {t("productionStudio.assets.drawAll")}
                    </Button>
                    {batchRunning ? (
                        <Button icon={<Square className="size-3.5" />} onClick={() => stopAssetImageBatch(props.scriptId)}>
                            {t("productionStudio.assets.drawAllStop")}
                        </Button>
                    ) : null}
                </div>
                {batchRunning ? (
                    <p className="text-xs text-stone-500">
                        {t("productionStudio.assets.drawAllProgress", {
                            done: imageBatch?.done ?? 0,
                            total: imageBatch?.total ?? missingPlates.length,
                            failed: imageBatch?.failed ?? 0,
                        })}
                    </p>
                ) : null}
                <p className="text-xs text-stone-500">
                    {t("productionStudio.assets.counts", {
                        characters: kindCounts.character,
                        scenes: kindCounts.scene,
                        props: kindCounts.prop,
                    })}
                </p>
                <Segmented
                    block
                    value={kind}
                    onChange={(value) => {
                        setKind(value as ProductionAssetKind);
                        setSelectedId(null);
                    }}
                    options={KINDS.map((item) => {
                        const count = kindCounts[item];
                        const label = t(`productionStudio.assets.kinds.${item}`);
                        return {
                            label: count ? `${label} · ${count}` : label,
                            value: item,
                        };
                    })}
                />
                <div className="min-h-0 flex-1 space-y-1 overflow-y-auto rounded-2xl border border-stone-200/80 p-2 dark:border-stone-700/80">
                    {assets.length ? (
                        assets.map((asset) => {
                            const Icon = KIND_ICON[asset.kind];
                            const live = ensureAssetVariants(asset);
                            const plate = selectedVariant(live);
                            const active = selected?.id === asset.id;
                            const ready = Boolean(live.imageUrl || live.adoptedImageUrl);
                            const plateCount = live.variants?.length ?? 0;
                            const thumbUrl = plate ? resolvedVariantImageUrl(plate) : "";
                            return (
                                <button
                                    key={asset.id}
                                    type="button"
                                    className={cn("mc-episode-nav-item", active && "is-active")}
                                    onClick={() => setSelectedId(asset.id)}
                                >
                                    {thumbUrl ? (
                                        <AssetListThumb
                                            storageKey={plate ? variantImageStorageKey(plate) : undefined}
                                            url={thumbUrl}
                                            name={asset.name}
                                        />
                                    ) : (
                                        <Icon className="size-3.5 shrink-0" />
                                    )}
                                    <span className="min-w-0 flex-1 truncate font-medium">{asset.name}</span>
                                    {plateCount >= 2 ? (
                                        <span className="text-[10px] opacity-70">
                                            {asset.kind === "scene"
                                                ? t("productionStudio.assets.dayNight")
                                                : t("productionStudio.assets.outfitCount", { n: plateCount })}
                                        </span>
                                    ) : null}
                                    {ready ? <span className="text-xs opacity-70">✓</span> : null}
                                </button>
                            );
                        })
                    ) : (
                        <p className="px-2 py-6 text-center text-xs text-stone-500">{t("productionStudio.assets.emptyKind")}</p>
                    )}
                </div>
            </aside>

            <div className="min-h-0 min-w-0 flex-1 overflow-y-auto rounded-2xl border border-stone-200/80 bg-white/70 p-4 dark:border-stone-700/80 dark:bg-stone-900/40">
                {busyBreakdown ? (
                    <div className="mb-4 space-y-2 rounded-xl border border-dashed border-stone-300 p-3 dark:border-stone-600">
                        <div className="flex items-center gap-2 text-sm font-medium">
                            <Spin size="small" />
                            {breakdownNote || t("productionStudio.assets.breakingDown")}
                        </div>
                        <p className="text-xs text-stone-500">
                            {t("productionStudio.assets.foundSoFar", foundCounts)}
                        </p>
                        {stream ? <pre className="max-h-40 overflow-auto whitespace-pre-wrap text-xs text-stone-500">{stream}</pre> : null}
                    </div>
                ) : null}

                {selected && selectedLive && selectedPlate ? (
                    <div className="space-y-4">
                        <input
                            ref={uploadInputRef}
                            type="file"
                            accept="image/*,.avif,.bmp,.gif,.heic,.heif,.jpg,.jpeg,.png,.webp"
                            multiple
                            className="hidden"
                            onChange={(event) => {
                                const files = event.target.files ? [...event.target.files] : [];
                                event.target.value = "";
                                if (files.length) uploadPlateImages(selectedLive, selectedPlate, files);
                            }}
                        />
                        <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                                <div className="text-lg font-semibold">{selected.name}</div>
                                <div className="text-xs text-stone-500">{t(`productionStudio.assets.kinds.${selected.kind}`)}</div>
                                {multi.characters || multi.scenes ? (
                                    <div className="mt-1 text-xs text-stone-500">
                                        {t("productionStudio.assets.multiHint", {
                                            characters: multi.characters,
                                            scenes: multi.scenes,
                                        })}
                                    </div>
                                ) : null}
                            </div>
                            <div className="flex flex-wrap gap-2">
                                <Button
                                    type="primary"
                                    loading={isAssetImageRunning(props.scriptId, selected.id, selectedPlate.id)}
                                    icon={
                                        isAssetImageRunning(props.scriptId, selected.id, selectedPlate.id) ? (
                                            <LoaderCircle className="size-3.5 animate-spin" />
                                        ) : (
                                            <Sparkles className="size-3.5" />
                                        )
                                    }
                                    onClick={() => generatePlate(selectedLive, selectedPlate)}
                                >
                                    {multiPlate
                                        ? t("productionStudio.assets.generatePlate")
                                        : t("productionStudio.assets.generateImage")}
                                </Button>
                                {multiPlate ? (
                                    <Button loading={drawingSelected} onClick={() => generateReadyPlates(selectedLive)}>
                                        {t("productionStudio.assets.generateAllPlates")}
                                    </Button>
                                ) : null}
                                <Button
                                    icon={<Upload className="size-3.5" />}
                                    loading={uploading}
                                    onClick={() => uploadInputRef.current?.click()}
                                >
                                    {t("productionStudio.assets.uploadImage")}
                                </Button>
                                <Button
                                    danger
                                    icon={<Trash2 className="size-3.5" />}
                                    onClick={() =>
                                        props.update((state) => ({
                                            ...state,
                                            assets: state.assets.filter((item) => item.id !== selected.id),
                                        }))
                                    }
                                >
                                    {t("productionStudio.assets.remove")}
                                </Button>
                            </div>
                        </div>

                        {multiPlate ? (
                            <div className="grid gap-3 sm:grid-cols-2">
                                {plates.map((variant) => {
                                    const src = resolvedVariantImageUrl(variant);
                                    const srcKey = variantImageStorageKey(variant);
                                    const active = variant.id === selectedPlate.id;
                                    const drawing = isAssetImageRunning(props.scriptId, selected.id, variant.id);
                                    return (
                                        <div
                                            key={variant.id}
                                            role="button"
                                            tabIndex={0}
                                            onClick={() =>
                                                props.update((state) => ({
                                                    ...state,
                                                    assets: state.assets.map((item) =>
                                                        item.id === selected.id
                                                            ? ensureAssetVariants({ ...item, selectedVariantId: variant.id })
                                                            : item,
                                                    ),
                                                }))
                                            }
                                            onKeyDown={(event) => {
                                                if (event.key !== "Enter" && event.key !== " ") return;
                                                event.preventDefault();
                                                props.update((state) => ({
                                                    ...state,
                                                    assets: state.assets.map((item) =>
                                                        item.id === selected.id
                                                            ? ensureAssetVariants({ ...item, selectedVariantId: variant.id })
                                                            : item,
                                                    ),
                                                }));
                                            }}
                                            className={cn(
                                                "overflow-hidden rounded-xl border text-left",
                                                active ? "border-teal-500" : "border-stone-200 dark:border-stone-700",
                                            )}
                                        >
                                            <div className="flex h-44 items-center justify-center bg-stone-50 dark:bg-stone-950/40">
                                                {src ? (
                                                    <ProductionImage
                                                        storageKey={srcKey}
                                                        url={src}
                                                        alt={variant.label}
                                                        className="max-h-44"
                                                        preview
                                                    />
                                                ) : (
                                                    <span className="text-xs text-stone-500">{t("productionStudio.assets.noImage")}</span>
                                                )}
                                                {drawing ? (
                                                    <div className="absolute">
                                                        <LoaderCircle className="size-5 animate-spin" />
                                                    </div>
                                                ) : null}
                                            </div>
                                            <div className="space-y-1 p-2.5">
                                                <div className="flex items-center justify-between gap-2">
                                                    <span className="text-sm font-medium">{variant.label}</span>
                                                    {src ? <span className="text-xs opacity-70">✓</span> : null}
                                                </div>
                                                {variant.episodeHint ? <p className="text-[11px] text-stone-500">{variant.episodeHint}</p> : null}
                                                {variant.evidence ? <p className="line-clamp-2 text-[11px] text-stone-500">{variant.evidence}</p> : null}
                                                {(variant.candidates?.length ?? 0) > 1 ? (
                                                    <div className="flex gap-1 overflow-x-auto pt-1">
                                                        {variant.candidates.map((url) => (
                                                            <button
                                                                key={url}
                                                                type="button"
                                                                className={cn(
                                                                    "h-10 w-16 shrink-0 overflow-hidden rounded border-2",
                                                                    variant.imageUrl === url ? "border-teal-500" : "border-transparent opacity-80",
                                                                )}
                                                                onClick={(event) => {
                                                                    event.stopPropagation();
                                                                    props.update((state) => ({
                                                                        ...state,
                                                                        assets: state.assets.map((item) =>
                                                                            item.id === selected.id
                                                                                ? patchAssetVariant(item, variant.id, {
                                                                                      imageUrl: url,
                                                                                      imageStorageKey: candidateStorageKey(variant, url),
                                                                                  })
                                                                                : item,
                                                                        ),
                                                                    }));
                                                                }}
                                                            >
                                                                <ProductionImage
                                                                    storageKey={candidateStorageKey(variant, url)}
                                                                    url={url}
                                                                    className="h-10 w-16"
                                                                    preview={false}
                                                                />
                                                            </button>
                                                        ))}
                                                    </div>
                                                ) : null}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        ) : (
                            <div className="mx-auto flex h-64 w-full max-w-3xl items-center justify-center overflow-hidden rounded-xl bg-stone-50 sm:h-72 dark:bg-stone-950/40">
                                {selectedSrc ? (
                                    <ProductionImage
                                        storageKey={selectedSrcKey}
                                        url={selectedSrc}
                                        alt={selected.name}
                                        className="max-h-72"
                                        preview
                                    />
                                ) : (
                                    <p className="text-sm text-stone-500">{t("productionStudio.assets.noImage")}</p>
                                )}
                            </div>
                        )}

                        {selected.kind === "scene" && multiPlate ? (
                            <p className="text-xs text-stone-500">{t("productionStudio.assets.dayNightHint")}</p>
                        ) : null}
                        {selected.kind === "character" && multiPlate ? (
                            <p className="text-xs text-stone-500">{t("productionStudio.assets.outfitHint")}</p>
                        ) : null}

                        <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs text-stone-500">{t("productionStudio.assets.ratio")}</span>
                            <Select
                                className="w-28"
                                value={selectedLive.ratio || DEFAULT_ASSET_RATIO}
                                aria-label={t("productionStudio.assets.ratio")}
                                options={ASSET_RATIOS.map((value) => ({ value, label: value }))}
                                onChange={(ratio) =>
                                    props.update((state) => ({
                                        ...state,
                                        assets: state.assets.map((item) =>
                                            item.id === selected.id ? applyAssetRatio(item, ratio) : item,
                                        ),
                                    }))
                                }
                            />
                        </div>

                        <div className="space-y-1.5">
                            <div className="text-xs font-medium text-stone-500">{t("productionStudio.assets.prompt")}</div>
                            <Input.TextArea
                                rows={5}
                                value={selectedPlate.prompt || selected.prompt}
                                onChange={(event) =>
                                    props.update((state) => ({
                                        ...state,
                                        assets: state.assets.map((item) =>
                                            item.id === selected.id
                                                ? patchAssetVariant(item, selectedPlate.id, { prompt: event.target.value })
                                                : item,
                                        ),
                                    }))
                                }
                            />
                        </div>
                        {selected.kind === "character" ? (
                            <div className="space-y-1.5">
                                <div className="text-xs font-medium text-stone-500">{t("productionStudio.assets.voice")}</div>
                                <Input
                                    value={selected.voice || ""}
                                    placeholder={t("productionStudio.assets.voicePlaceholder")}
                                    onChange={(event) =>
                                        props.update((state) => ({
                                            ...state,
                                            assets: state.assets.map((item) =>
                                                item.id === selected.id ? { ...item, voice: event.target.value } : item,
                                            ),
                                        }))
                                    }
                                />
                            </div>
                        ) : null}
                        <div className="space-y-2">
                            <div className="flex items-center justify-between gap-2">
                                <div className="text-xs font-medium text-stone-500">{t("productionStudio.assets.candidates")}</div>
                                {activeCandidates.length > 1 ? (
                                    <Popconfirm
                                        title={t("productionStudio.assets.clearCandidatesConfirm")}
                                        okText={t("productionStudio.assets.clearCandidates")}
                                        cancelText={t("common.cancel")}
                                        onConfirm={() => {
                                            props.update((state) => ({
                                                ...state,
                                                assets: state.assets.map((item) =>
                                                    item.id === selected.id
                                                        ? pruneVariantCandidates(item, selectedPlate.id)
                                                        : item,
                                                ),
                                            }));
                                            message.success(t("productionStudio.assets.candidatesCleared"));
                                        }}
                                    >
                                        <Button size="small">{t("productionStudio.assets.clearCandidates")}</Button>
                                    </Popconfirm>
                                ) : null}
                            </div>
                            <div className="flex flex-wrap gap-3">
                                {activeCandidates.map((url) => (
                                    <div key={url} className="w-40 space-y-2">
                                        <div className="flex h-24 items-center justify-center overflow-hidden rounded-lg bg-stone-50 dark:bg-stone-950/40">
                                            <ProductionImage
                                                storageKey={candidateStorageKey(selectedPlate, url)}
                                                url={url}
                                                className="max-h-24"
                                                preview
                                            />
                                        </div>
                                        <Button size="small" block onClick={() => void adopt(selectedLive, selectedPlate, url)}>
                                            {t("productionStudio.assets.adopt")}
                                        </Button>
                                        <Button
                                            size="small"
                                            danger
                                            block
                                            icon={<Trash2 className="size-3" />}
                                            onClick={() => {
                                                props.update((state) => ({
                                                    ...state,
                                                    assets: state.assets.map((item) =>
                                                        item.id === selected.id
                                                            ? removeVariantCandidate(item, selectedPlate.id, url)
                                                            : item,
                                                    ),
                                                }));
                                                message.success(t("productionStudio.assets.candidateDeleted"));
                                            }}
                                        >
                                            {t("productionStudio.assets.deleteCandidate")}
                                        </Button>
                                    </div>
                                ))}
                                {!activeCandidates.length ? (
                                    <p className="text-sm text-stone-500">{t("productionStudio.assets.noImage")}</p>
                                ) : null}
                            </div>
                        </div>
                    </div>
                ) : (
                    <p className="py-16 text-center text-sm text-stone-500">{t("productionStudio.assets.pickAsset")}</p>
                )}
            </div>
        </div>
    );
}
