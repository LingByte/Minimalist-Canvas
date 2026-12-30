import { useState } from "react";
import { App, Button, Switch } from "antd";
import { Download, Film } from "lucide-react";
import { useTranslation } from "react-i18next";

import { exportAssembledVideo, includedShotTakes } from "@canvas/lib/production/assemble-export";
import { productionTakeBytes, resolveProductionVideoUrl } from "@canvas/lib/production/production-media";
import type { ProductionPanelProps, ShotTake } from "@canvas/lib/production/types";
import { isTauri } from "@canvas/services/fs-store";
import { EmptyState } from "@canvas/components/ui/empty-state";
import { ProductionVideo } from "./production-media";

export function ProductionAssemblePanel(props: ProductionPanelProps) {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const shots = props.state.shots.filter((shot) => shot.takes.length > 0);
    const includedCount = includedShotTakes(shots).length;
    const [exporting, setExporting] = useState(false);
    const [exportHint, setExportHint] = useState("");

    const downloadTake = async (take: ShotTake, name: string) => {
        try {
            const local = await productionTakeBytes(take);
            const src = local ? URL.createObjectURL(local) : await resolveProductionVideoUrl(take.storageKey, take.url);
            const response = await fetch(src);
            const blob = local || (await response.blob());
            if (local) URL.revokeObjectURL(src);
            const objectUrl = URL.createObjectURL(blob);
            const anchor = document.createElement("a");
            anchor.href = objectUrl;
            anchor.download = `${name || "shot"}.mp4`;
            anchor.click();
            URL.revokeObjectURL(objectUrl);
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("productionStudio.assemble.downloadFailed"));
        }
    };

    const exportFilm = async () => {
        if (!isTauri()) {
            message.warning(t("productionStudio.assemble.desktopOnly"));
            return;
        }
        if (!includedCount) {
            message.warning(t("productionStudio.assemble.needIncluded"));
            return;
        }
        setExporting(true);
        setExportHint(t("productionStudio.assemble.ensuringFfmpeg"));
        try {
            const path = await exportAssembledVideo({
                shots,
                defaultName: `script-${props.scriptId.slice(0, 8)}-assemble.mp4`,
                onProgress: (progress) => {
                    if (progress.phase === "ensureFfmpeg") {
                        setExportHint(t("productionStudio.assemble.ensuringFfmpeg"));
                    } else if (progress.phase === "downloadClips") {
                        setExportHint(
                            t("productionStudio.assemble.downloadingClips", {
                                current: progress.current || 0,
                                total: progress.total || includedCount,
                            }),
                        );
                    } else if (progress.phase === "concat") {
                        setExportHint(t("productionStudio.assemble.concatenating"));
                    } else {
                        setExportHint("");
                    }
                },
            });
            message.success(t("productionStudio.assemble.exportDone", { path }));
        } catch (error) {
            if ((error as { name?: string })?.name === "AbortError") return;
            message.error(error instanceof Error ? error.message : t("productionStudio.assemble.exportFailed"));
        } finally {
            setExporting(false);
            setExportHint("");
        }
    };

    if (!shots.length) {
        return (
            <div className="flex h-full items-center justify-center rounded-2xl border border-stone-200/80 dark:border-stone-700/80">
                <EmptyState description={t("productionStudio.assemble.empty")} />
            </div>
        );
    }

    return (
        <div className="h-full min-h-0 space-y-3 overflow-y-auto">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-stone-500">{t("productionStudio.assemble.hint")}</p>
                <Button
                    type="primary"
                    icon={<Film className="size-3.5" />}
                    loading={exporting}
                    disabled={!includedCount}
                    onClick={() => void exportFilm()}
                >
                    {t("productionStudio.assemble.exportFilm")}
                </Button>
            </div>
            {exportHint ? <p className="text-xs text-stone-500">{exportHint}</p> : null}
            <ul className="space-y-3">
                {shots.map((shot, index) => {
                    const picked = shot.picked ?? shot.takes.length - 1;
                    const take = shot.takes[picked];
                    return (
                        <li
                            key={shot.id}
                            className="rounded-2xl border border-stone-200/80 bg-white/70 p-4 dark:border-stone-700/80 dark:bg-stone-900/40"
                        >
                            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                                <div className="min-w-0">
                                    <div className="font-semibold">
                                        #{index + 1} · {t("scriptsLibrary.episodes.item", { n: shot.episode })} ·{" "}
                                        {shot.scene || t("productionStudio.storyboard.untitledShot")}
                                    </div>
                                    <div className="text-xs text-stone-500">
                                        {t("productionStudio.assemble.takeCount", { count: shot.takes.length })}
                                    </div>
                                </div>
                                <div className="flex items-center gap-3">
                                    <label className="flex items-center gap-2 text-sm">
                                        <span>{t("productionStudio.assemble.include")}</span>
                                        <Switch
                                            checked={shot.include}
                                            onChange={(checked) =>
                                                props.update((state) => ({
                                                    ...state,
                                                    shots: state.shots.map((item) =>
                                                        item.id === shot.id ? { ...item, include: checked } : item,
                                                    ),
                                                }))
                                            }
                                        />
                                    </label>
                                    {take ? (
                                        <Button
                                            icon={<Download className="size-3.5" />}
                                            onClick={() => void downloadTake(take, `ep${shot.episode}-shot${index + 1}`)}
                                        >
                                            {t("productionStudio.assemble.download")}
                                        </Button>
                                    ) : null}
                                </div>
                            </div>
                            {take ? (
                                <ProductionVideo
                                    storageKey={take.storageKey}
                                    url={take.url}
                                    emptyLabel={t("productionStudio.storyboard.noVideo")}
                                />
                            ) : null}
                            {shot.takes.length > 1 ? (
                                <div className="mt-3 flex flex-wrap gap-2">
                                    {shot.takes.map((item, takeIndex) => (
                                        <Button
                                            key={`${shot.id}-${takeIndex}`}
                                            size="small"
                                            type={picked === takeIndex ? "primary" : "default"}
                                            onClick={() =>
                                                props.update((state) => ({
                                                    ...state,
                                                    shots: state.shots.map((row) =>
                                                        row.id === shot.id ? { ...row, picked: takeIndex } : row,
                                                    ),
                                                }))
                                            }
                                        >
                                            {t("productionStudio.assemble.take", { n: takeIndex + 1 })}
                                        </Button>
                                    ))}
                                </div>
                            ) : null}
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}
