import { useEffect, useMemo, useState } from "react";
import { App, Button, Image, Input, Segmented, Spin } from "antd";
import { LoaderCircle, MapPin, Package, Sparkles, Trash2, User } from "lucide-react";
import { useTranslation } from "react-i18next";

import { syncAssetsFromBreakdown } from "@canvas/lib/production/assets-from-breakdown";
import { runScriptBreakdown } from "@canvas/lib/production/breakdown";
import type { ProductionAsset, ProductionAssetKind, ProductionPanelProps } from "@canvas/lib/production/types";
import { resolveBoundSkills } from "@canvas/lib/skill-slots/resolve";
import { cn } from "@canvas/lib/utils";
import { useAssetStore } from "@canvas/stores/use-asset-store";
import { useBuiltinSkillStore } from "@canvas/stores/use-builtin-skill-store";
import { useConfigStore, useEffectiveConfig } from "@canvas/stores/use-config-store";
import { useProductionJobsStore } from "@canvas/stores/use-production-jobs-store";
import { useSkillSlotStore } from "@canvas/stores/use-skill-slot-store";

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
    const isAssetImageRunning = useProductionJobsStore((state) => state.isAssetImageRunning);
    const breakdownSkills = useMemo(
        () => resolveBoundSkills("asset.breakdown", skillBindings, skillsAll),
        [skillBindings, skillsAll],
    );

    useEffect(() => {
        void loadSkills();
    }, [loadSkills]);

    const [kind, setKind] = useState<ProductionAssetKind>("character");
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [stream, setStream] = useState("");

    const assets = useMemo(
        () => props.state.assets.filter((asset) => asset.kind === kind),
        [kind, props.state.assets],
    );
    const selected = assets.find((asset) => asset.id === selectedId) || assets[0] || null;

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
        await props.track("breakdown", async () => {
            const breakdown = await runScriptBreakdown({
                content: props.scriptContent,
                config,
                model: props.textModel,
                skills: breakdownSkills,
                onStream: setStream,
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
                breakdown,
                assets: syncAssetsFromBreakdown(breakdown, state.assets, state.style),
            }));
            setStream("");
            message.success(t("productionStudio.assets.breakdownDone"));
        });
    };

    const generateOne = (asset: ProductionAsset) => {
        if (!ensureModels("image")) return;
        if (isAssetImageRunning(props.scriptId, asset.id)) return;
        message.info(t("productionStudio.assets.imageStarted", { name: asset.name }));
        // Session-level job runner: survives leaving the production editor.
        void enqueueAssetImage({
            scriptId: props.scriptId,
            asset,
            config,
            model: props.imageModel,
        })
            .then(() => {
                message.success(t("productionStudio.assets.imageDone", { name: asset.name }));
            })
            .catch((error) => {
                if ((error as { name?: string })?.name === "AbortError") return;
                message.error(error instanceof Error ? error.message : t("productionStudio.taskFailed"));
            });
    };

    const adopt = async (asset: ProductionAsset, url: string) => {
        props.update((state) => ({
            ...state,
            assets: state.assets.map((item) =>
                item.id === asset.id ? { ...item, imageUrl: url, adoptedImageUrl: url } : item,
            ),
        }));
        try {
            const id = addAsset({
                kind: "image",
                title: asset.name,
                coverUrl: url,
                tags: ["production", asset.kind],
                note: asset.prompt,
                source: "production",
                data: { dataUrl: url, width: 0, height: 0, bytes: 0, mimeType: "image/png" },
            });
            props.update((state) => ({
                ...state,
                assets: state.assets.map((item) => (item.id === asset.id ? { ...item, localAssetId: id } : item)),
            }));
            message.success(t("productionStudio.assets.adopted"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("productionStudio.assets.adoptFailed"));
        }
    };

    const busyBreakdown = props.busy.has("breakdown");

    return (
        <div className="flex h-full min-h-0 flex-col gap-3 lg:flex-row">
            <aside className="flex w-full shrink-0 flex-col gap-3 lg:w-72">
                <div className="flex flex-wrap gap-2">
                    <Button type="primary" icon={<Sparkles className="size-3.5" />} loading={busyBreakdown} onClick={() => void runBreakdown()}>
                        {t("productionStudio.assets.runBreakdown")}
                    </Button>
                </div>
                <Segmented
                    block
                    value={kind}
                    onChange={(value) => {
                        setKind(value as ProductionAssetKind);
                        setSelectedId(null);
                    }}
                    options={KINDS.map((item) => ({
                        label: t(`productionStudio.assets.kinds.${item}`),
                        value: item,
                    }))}
                />
                <div className="min-h-0 flex-1 space-y-1 overflow-y-auto rounded-2xl border border-stone-200/80 p-2 dark:border-stone-700/80">
                    {assets.length ? (
                        assets.map((asset) => {
                            const Icon = KIND_ICON[asset.kind];
                            const active = selected?.id === asset.id;
                            const ready = Boolean(asset.imageUrl || asset.adoptedImageUrl);
                            return (
                                <button
                                    key={asset.id}
                                    type="button"
                                    className={cn("mc-episode-nav-item", active && "is-active")}
                                    onClick={() => setSelectedId(asset.id)}
                                >
                                    <Icon className="size-3.5 shrink-0" />
                                    <span className="min-w-0 flex-1 truncate font-medium">{asset.name}</span>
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
                            {t("productionStudio.assets.breakingDown")}
                        </div>
                        {stream ? <pre className="max-h-40 overflow-auto whitespace-pre-wrap text-xs text-stone-500">{stream}</pre> : null}
                    </div>
                ) : null}

                {selected ? (
                    <div className="space-y-4">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                                <div className="text-lg font-semibold">{selected.name}</div>
                                <div className="text-xs text-stone-500">{t(`productionStudio.assets.kinds.${selected.kind}`)}</div>
                            </div>
                            <div className="flex flex-wrap gap-2">
                                <Button
                                    type="primary"
                                    loading={isAssetImageRunning(props.scriptId, selected.id)}
                                    icon={
                                        isAssetImageRunning(props.scriptId, selected.id) ? (
                                            <LoaderCircle className="size-3.5 animate-spin" />
                                        ) : (
                                            <Sparkles className="size-3.5" />
                                        )
                                    }
                                    onClick={() => generateOne(selected)}
                                >
                                    {t("productionStudio.assets.generateImage")}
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
                        <div className="space-y-1.5">
                            <div className="text-xs font-medium text-stone-500">{t("productionStudio.assets.prompt")}</div>
                            <Input.TextArea
                                rows={5}
                                value={selected.prompt}
                                onChange={(event) =>
                                    props.update((state) => ({
                                        ...state,
                                        assets: state.assets.map((item) =>
                                            item.id === selected.id ? { ...item, prompt: event.target.value } : item,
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
                            <div className="text-xs font-medium text-stone-500">{t("productionStudio.assets.candidates")}</div>
                            <div className="flex flex-wrap gap-3">
                                {(selected.candidates.length ? selected.candidates : selected.imageUrl ? [selected.imageUrl] : []).map(
                                    (url) => (
                                        <div key={url} className="space-y-2">
                                            <Image src={url} width={120} height={160} className="rounded-lg object-cover" />
                                            <Button size="small" block onClick={() => void adopt(selected, url)}>
                                                {t("productionStudio.assets.adopt")}
                                            </Button>
                                        </div>
                                    ),
                                )}
                                {!selected.candidates.length && !selected.imageUrl ? (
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
