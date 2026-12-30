import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { App, Button, Segmented, Spin } from "antd";
import { ArrowLeft, Check, FolderOpen, LoaderCircle, Save } from "lucide-react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";

import { ModelPicker } from "@canvas/components/model-picker";
import {
    hydrateProductionAssets,
    needsCinematicPromptMigration,
    needsVariantHydration,
    syncAssetsFromBreakdown,
} from "@canvas/lib/production/assets-from-breakdown";
import { emptyBreakdown } from "@canvas/lib/production/defaults";
import { openProductionFolder } from "@canvas/lib/production/production-folder";
import { DEFAULT_STYLE } from "@canvas/lib/production/prompts";
import { isTauri } from "@canvas/services/fs-store";
import {
    mergePersistedProductionMedia,
    persistProductionStateMedia,
    productionMediaNeedsPersist,
} from "@canvas/lib/production/production-media";
import type { ProductionTab } from "@canvas/lib/production/types";
import { selectableModelsByCapability, useConfigStore, useEffectiveConfig } from "@canvas/stores/use-config-store";
import { useProductionJobsStore } from "@canvas/stores/use-production-jobs-store";
import { useProductionStoryboardJobsStore } from "@canvas/stores/use-production-storyboard-jobs-store";
import { useProductionStore } from "@canvas/stores/use-production-store";
import { useScriptStore } from "@canvas/stores/use-script-store";
import { ProductionAssemblePanel } from "./assemble-panel";
import { ProductionAssetsPanel } from "./assets-panel";
import { ProductionStoryboardPanel } from "./storyboard-panel";

const TABS: ProductionTab[] = ["assets", "storyboard", "assemble"];

export default function ProductionEditorPage() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const { scriptId = "" } = useParams<{ scriptId: string }>();
    const [searchParams, setSearchParams] = useSearchParams();
    const { message } = App.useApp();
    const config = useEffectiveConfig();
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);

    const getScript = useScriptStore((state) => state.get);
    const loadProduction = useProductionStore((state) => state.load);
    const updateProduction = useProductionStore((state) => state.update);
    const saveProduction = useProductionStore((state) => state.save);
    const flushAndReset = useProductionStore((state) => state.flushAndReset);
    const state = useProductionStore((state) => state.state);
    const loading = useProductionStore((state) => state.loading);
    const loadError = useProductionStore((state) => state.error);
    const saving = useProductionStore((state) => state.saving);
    const dirty = useProductionStore((state) => state.dirty);
    // useShallow: runningKeys builds a new array each call; Object.is would infinite-loop.
    const backgroundImageKeys = useProductionJobsStore(
        useShallow((store) => store.runningKeys(scriptId)),
    );
    const backgroundStoryboardKeys = useProductionStoryboardJobsStore(
        useShallow((store) => store.runningKeys(scriptId)),
    );
    const ensureVideoPolling = useProductionStoryboardJobsStore((store) => store.ensureVideoPolling);
    const backgroundJobCount = backgroundImageKeys.length + backgroundStoryboardKeys.length;
    const imageBatch = useProductionJobsStore((store) => store.batches[scriptId]);

    const [title, setTitle] = useState("");
    const [content, setContent] = useState("");
    const [missing, setMissing] = useState(false);
    const [busyKeys, setBusyKeys] = useState<string[]>([]);
    const jobProgressRef = useRef<Record<string, number>>({});
    const [jobProgress, setJobProgress] = useState<Record<string, number>>({});

    const tabParam = searchParams.get("tab");
    const tab: ProductionTab = TABS.includes(tabParam as ProductionTab) ? (tabParam as ProductionTab) : "assets";

    const textModels = useMemo(() => selectableModelsByCapability(config, "text"), [config]);
    const imageModels = useMemo(() => selectableModelsByCapability(config, "image"), [config]);
    const videoModels = useMemo(() => selectableModelsByCapability(config, "video"), [config]);

    useEffect(() => {
        let cancelled = false;
        setMissing(false);
        void (async () => {
            try {
                const script = await getScript(scriptId);
                if (cancelled) return;
                if (!script) {
                    setMissing(true);
                    return;
                }
                setTitle(script.title);
                setContent(script.content);
                // Production visual style is the cinematic sheet prefix (FM DEFAULT_STYLE),
                // not the script wizard genre tag (e.g. "现代 · 情感").
                const loaded = await loadProduction(scriptId, {
                    textModel: config.textModel || textModels[0] || "",
                    imageModel: config.imageModel || imageModels[0] || "",
                    videoModel: config.videoModel || videoModels[0] || "",
                    background: script.workspace?.idea || "",
                    style: DEFAULT_STYLE,
                });
                if (cancelled) return;
                const textModel = loaded.textModel || config.textModel || textModels[0] || "";
                const imageModel = loaded.imageModel || config.imageModel || imageModels[0] || "";
                const videoModel = loaded.videoModel || config.videoModel || videoModels[0] || "";
                const migrateSheets = needsCinematicPromptMigration(loaded);
                const migrateVariants = needsVariantHydration(loaded.assets);
                if (
                    textModel !== loaded.textModel ||
                    imageModel !== loaded.imageModel ||
                    videoModel !== loaded.videoModel ||
                    migrateSheets ||
                    migrateVariants
                ) {
                    updateProduction((current) => {
                        const style = migrateSheets ? DEFAULT_STYLE : current.style || DEFAULT_STYLE;
                        let assets = current.assets;
                        if (migrateSheets) {
                            assets = syncAssetsFromBreakdown(
                                current.breakdown || emptyBreakdown(),
                                current.assets,
                                style,
                                { refreshUntouched: true, refreshAutoSheets: true },
                            );
                        }
                        if (migrateVariants || migrateSheets) {
                            assets = hydrateProductionAssets({
                                ...current,
                                style,
                                assets,
                            });
                        }
                        return {
                            ...current,
                            textModel,
                            imageModel,
                            videoModel,
                            style,
                            assets,
                        };
                    });
                }
                const snapshot = useProductionStore.getState().state || loaded;
                if (productionMediaNeedsPersist(snapshot)) {
                    void persistProductionStateMedia(snapshot)
                        .then((persisted) => {
                            if (cancelled) return;
                            updateProduction((current) => mergePersistedProductionMedia(current, persisted));
                        })
                        .catch(() => undefined);
                }
            } catch (error) {
                if (cancelled) return;
                message.error(error instanceof Error ? error.message : t("productionStudio.loadFailed"));
            }
        })();
        return () => {
            cancelled = true;
            // Flush dirty edits, but keep in-flight image/storyboard jobs alive in the jobs stores.
            void flushAndReset();
        };
    }, [
        config.imageModel,
        config.textModel,
        config.videoModel,
        flushAndReset,
        getScript,
        imageModels,
        loadProduction,
        message,
        scriptId,
        t,
        textModels,
        updateProduction,
        videoModels,
    ]);

    const track = useCallback(
        async (key: string, task: () => Promise<void>) => {
            setBusyKeys((current) => (current.includes(key) ? current : [...current, key]));
            try {
                await task();
            } catch (error) {
                if ((error as { name?: string })?.name === "AbortError") return;
                message.error(error instanceof Error ? error.message : t("productionStudio.taskFailed"));
            } finally {
                setBusyKeys((current) => current.filter((item) => item !== key));
            }
        },
        [message, t],
    );

    const busy = useMemo(
        () => new Set([...busyKeys, ...backgroundImageKeys, ...backgroundStoryboardKeys]),
        [backgroundImageKeys, backgroundStoryboardKeys, busyKeys],
    );
    const busyTotal = busyKeys.length + backgroundJobCount;

    useEffect(() => {
        if (!scriptId || !(state?.videoJobs || []).length) return;
        ensureVideoPolling(scriptId, config);
    }, [config, ensureVideoPolling, scriptId, state?.videoJobs]);

    const syncProgress = useCallback((next: Record<string, number>) => {
        jobProgressRef.current = next;
        setJobProgress({ ...next });
    }, []);

    // Expose mutable progress bag for panels.
    const progressProxy = useMemo(() => {
        return new Proxy(jobProgress, {
            set(_target, prop, value) {
                if (typeof prop !== "string") return false;
                syncProgress({ ...jobProgressRef.current, [prop]: Number(value) || 0 });
                return true;
            },
            get(_target, prop) {
                if (typeof prop !== "string") return undefined;
                return jobProgressRef.current[prop];
            },
        });
    }, [jobProgress, syncProgress]);

    if (missing) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-3 px-4">
                <p className="text-sm text-stone-500">{t("productionStudio.notFound")}</p>
                <Button icon={<ArrowLeft className="size-3.5" />} onClick={() => navigate("/production")}>
                    {t("productionStudio.back")}
                </Button>
            </div>
        );
    }

    if (loading || !state) {
        if (!loading && loadError) {
            return (
                <div className="flex h-full flex-col items-center justify-center gap-3 px-4">
                    <p className="text-sm text-stone-500">{loadError || t("productionStudio.loadFailed")}</p>
                    <Button icon={<ArrowLeft className="size-3.5" />} onClick={() => navigate("/production")}>
                        {t("productionStudio.back")}
                    </Button>
                </div>
            );
        }
        return (
            <div className="flex h-full items-center justify-center">
                <Spin />
            </div>
        );
    }

    const panelProps = {
        scriptId,
        state,
        update: updateProduction,
        flushSave: saveProduction,
        busy,
        track,
        jobProgress: progressProxy,
    };

    return (
        <div className="flex h-full flex-col overflow-hidden bg-background text-stone-800 dark:text-stone-100">
            <header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-stone-200 px-4 py-3 dark:border-stone-800">
                <Button type="text" icon={<ArrowLeft className="size-4" />} onClick={() => navigate("/production")}>
                    {t("productionStudio.back")}
                </Button>
                <div className="min-w-0 flex-1">
                    <div className="truncate text-lg font-semibold">{title || t("scriptsLibrary.untitled")}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-stone-500">
                        <span className="inline-flex items-center gap-1">
                            {saving ? <LoaderCircle className="size-3 animate-spin" /> : <Check className="size-3" />}
                            {saving
                                ? t("scriptsLibrary.saving")
                                : dirty
                                  ? t("scriptsLibrary.unsaved")
                                  : t("scriptsLibrary.saved")}
                        </span>
                        {busyTotal ? <span>· {t("productionStudio.busy", { count: busyTotal })}</span> : null}
                    </div>
                </div>
                <Segmented
                    size="small"
                    value={tab}
                    onChange={(value) => setSearchParams({ tab: String(value) })}
                    options={TABS.map((item) => ({
                        value: item,
                        label: t(`productionStudio.tabs.${item}`),
                    }))}
                />
                {isTauri() ? (
                    <Button
                        icon={<FolderOpen className="size-3.5" />}
                        onClick={() => {
                            void openProductionFolder(scriptId, state).catch((error) => {
                                message.error(error instanceof Error ? error.message : t("productionStudio.openFolderFailed"));
                            });
                        }}
                    >
                        {t("productionStudio.openFolder")}
                    </Button>
                ) : null}
                <Button icon={<Save className="size-3.5" />} loading={saving} onClick={() => void saveProduction()}>
                    {t("productionStudio.save")}
                </Button>
            </header>

            <div className="flex shrink-0 flex-wrap gap-3 border-b border-stone-200 px-4 py-3 dark:border-stone-800">
                <div className="min-w-[12rem] flex-1 space-y-1">
                    <div className="text-xs text-stone-500">{t("productionStudio.models.text")}</div>
                    <ModelPicker
                        config={config}
                        value={state.textModel}
                        onChange={(model) => updateProduction((current) => ({ ...current, textModel: model }))}
                        capability="text"
                        fullWidth
                        onMissingConfig={() => openConfigDialog(true, "channels")}
                    />
                </div>
                <div className="min-w-[12rem] flex-1 space-y-1">
                    <div className="text-xs text-stone-500">{t("productionStudio.models.image")}</div>
                    <ModelPicker
                        config={config}
                        value={state.imageModel}
                        onChange={(model) => updateProduction((current) => ({ ...current, imageModel: model }))}
                        capability="image"
                        fullWidth
                        onMissingConfig={() => openConfigDialog(true, "channels")}
                    />
                </div>
                <div className="min-w-[12rem] flex-1 space-y-1">
                    <div className="text-xs text-stone-500">{t("productionStudio.models.video")}</div>
                    <ModelPicker
                        config={config}
                        value={state.videoModel}
                        onChange={(model) => updateProduction((current) => ({ ...current, videoModel: model }))}
                        capability="video"
                        fullWidth
                        onMissingConfig={() => openConfigDialog(true, "channels")}
                    />
                </div>
            </div>

            <main className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
                {imageBatch?.status === "running" ? (
                    <p className="mb-3 rounded-xl border border-stone-200/80 bg-white/70 px-3 py-2 text-xs text-stone-500 dark:border-stone-700/80 dark:bg-stone-900/40">
                        {t("productionStudio.assets.drawAllProgress", {
                            done: imageBatch.done,
                            total: imageBatch.total,
                            failed: imageBatch.failed,
                        })}
                    </p>
                ) : null}
                {tab === "assets" ? (
                    <ProductionAssetsPanel
                        {...panelProps}
                        scriptContent={content}
                        textModel={state.textModel}
                        imageModel={state.imageModel}
                    />
                ) : null}
                {tab === "storyboard" ? (
                    <ProductionStoryboardPanel
                        {...panelProps}
                        scriptContent={content}
                        textModel={state.textModel}
                        videoModel={state.videoModel}
                    />
                ) : null}
                {tab === "assemble" ? <ProductionAssemblePanel {...panelProps} /> : null}
            </main>
        </div>
    );
}
