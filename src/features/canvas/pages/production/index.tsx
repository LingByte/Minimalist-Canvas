import { useEffect, useMemo, useState } from "react";
import { App, Button, Input, Spin } from "antd";
import { ArrowRight, Clapperboard, Film, FolderOpen, Images, Search } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { productionStats } from "@canvas/lib/production/defaults";
import { openProductionFolder, openProductionsFolder } from "@canvas/lib/production/production-folder";
import type { ProductionStats } from "@canvas/lib/production/types";
import { isTauri } from "@canvas/services/fs-store";
import { useProductionJobsStore } from "@canvas/stores/use-production-jobs-store";
import { peekProductionState } from "@canvas/stores/use-production-store";
import { useScriptStore } from "@canvas/stores/use-script-store";
import { EmptyState } from "@canvas/components/ui/empty-state";

function formatUpdatedAt(value: string) {
    try {
        return new Date(value).toLocaleString();
    } catch {
        return value;
    }
}

export default function ProductionPage() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const { message } = App.useApp();
    const scripts = useScriptStore((state) => state.scripts);
    const loading = useScriptStore((state) => state.loading);
    const loaded = useScriptStore((state) => state.loaded);
    const load = useScriptStore((state) => state.load);
    const [query, setQuery] = useState("");
    const [statsById, setStatsById] = useState<Record<string, ProductionStats>>({});
    const imageBatches = useProductionJobsStore((state) => state.batches);

    useEffect(() => {
        void load();
    }, [load]);

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            const next: Record<string, ProductionStats> = {};
            for (const script of scripts) {
                try {
                    const state = await peekProductionState(script.id);
                    next[script.id] = productionStats(state);
                } catch {
                    next[script.id] = productionStats(null);
                }
            }
            if (!cancelled) setStatsById(next);
        })();
        return () => {
            cancelled = true;
        };
    }, [scripts, imageBatches]);

    const filtered = useMemo(() => {
        const keyword = query.trim().toLowerCase();
        if (!keyword) return scripts;
        return scripts.filter((script) =>
            [script.title, script.content, script.source].some((value) => value.toLowerCase().includes(keyword)),
        );
    }, [query, scripts]);

    const overview = useMemo(() => {
        const values = Object.values(statsById);
        return {
            scripts: scripts.length,
            assetsReady: values.reduce((sum, item) => sum + item.assetReady, 0),
            assetsTotal: values.reduce((sum, item) => sum + item.assetTotal, 0),
            shots: values.reduce((sum, item) => sum + item.shotTotal, 0),
            shotsReady: values.reduce((sum, item) => sum + item.shotReady, 0),
        };
    }, [scripts.length, statsById]);

    return (
        <div className="flex h-full flex-col overflow-hidden bg-background text-stone-800 dark:text-stone-100">
            <main className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:py-8">
                <div className="mx-auto max-w-5xl space-y-6">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                            <h1 className="text-2xl font-semibold tracking-tight">{t("productionStudio.title")}</h1>
                            <p className="mt-1 text-sm text-stone-500 dark:text-stone-400">{t("productionStudio.subtitle")}</p>
                        </div>
                        {isTauri() ? (
                            <Button
                                icon={<FolderOpen className="size-3.5" />}
                                onClick={() => {
                                    void openProductionsFolder().catch((error) => {
                                        message.error(error instanceof Error ? error.message : t("productionStudio.openFolderFailed"));
                                    });
                                }}
                            >
                                {t("productionStudio.openProductionsFolder")}
                            </Button>
                        ) : null}
                    </div>

                    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                        {[
                            { icon: Clapperboard, label: t("productionStudio.stats.scripts"), value: overview.scripts },
                            {
                                icon: Images,
                                label: t("productionStudio.stats.assets"),
                                value: `${overview.assetsReady}/${overview.assetsTotal}`,
                            },
                            { icon: Film, label: t("productionStudio.stats.shots"), value: overview.shots },
                            {
                                icon: ArrowRight,
                                label: t("productionStudio.stats.shotsReady"),
                                value: `${overview.shotsReady}/${overview.shots}`,
                            },
                        ].map((item) => (
                            <div
                                key={item.label}
                                className="flex items-center gap-3 rounded-2xl border border-stone-200/80 bg-white/80 px-4 py-3.5 dark:border-stone-700/80 dark:bg-stone-900/50"
                            >
                                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-200">
                                    <item.icon className="size-5" />
                                </span>
                                <div className="min-w-0">
                                    <div className="text-xl font-bold leading-tight">{item.value}</div>
                                    <div className="truncate text-xs text-stone-500">{item.label}</div>
                                </div>
                            </div>
                        ))}
                    </section>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <h2 className="font-semibold">{t("productionStudio.pickScript")}</h2>
                        <Input
                            allowClear
                            className="max-w-xs"
                            prefix={<Search className="size-4 text-stone-400" />}
                            value={query}
                            placeholder={t("productionStudio.search")}
                            onChange={(event) => setQuery(event.target.value)}
                        />
                    </div>

                    {!loaded || loading ? (
                        <div className="flex justify-center py-20">
                            <Spin />
                        </div>
                    ) : filtered.length ? (
                        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                            {filtered.map((script) => {
                                const stats = statsById[script.id] || productionStats(null);
                                return (
                                    <li key={script.id}>
                                        <div className="group flex h-full min-h-[9rem] w-full flex-col gap-3 rounded-2xl border border-stone-200/80 bg-white/80 p-4 text-left transition hover:border-stone-300 dark:border-stone-700/80 dark:bg-stone-900/50 dark:hover:border-stone-600">
                                            <button type="button" className="flex flex-1 flex-col gap-3 text-left" onClick={() => navigate(`/production/${script.id}`)}>
                                                <span className="flex size-10 items-center justify-center rounded-xl bg-stone-100 text-stone-600 dark:bg-stone-800 dark:text-stone-300">
                                                    <Clapperboard className="size-5" />
                                                </span>
                                                <span className="min-w-0 space-y-1">
                                                    <span className="line-clamp-2 block text-base font-semibold leading-snug">
                                                        {script.title}
                                                    </span>
                                                    <span className="block text-xs text-stone-500">
                                                        {formatUpdatedAt(script.updatedAt)} · {t(`scriptsLibrary.sources.${script.source}`)}
                                                    </span>
                                                    <span className="block text-xs text-stone-500">
                                                        {t("productionStudio.cardStats", {
                                                            assets: `${stats.assetReady}/${stats.assetTotal}`,
                                                            shots: `${stats.shotReady}/${stats.shotTotal}`,
                                                        })}
                                                    </span>
                                                    {imageBatches[script.id]?.status === "running" ? (
                                                        <span className="block text-xs text-stone-500">
                                                            {t("productionStudio.assets.drawAllProgress", {
                                                                done: imageBatches[script.id]?.done ?? 0,
                                                                total: imageBatches[script.id]?.total ?? 0,
                                                                failed: imageBatches[script.id]?.failed ?? 0,
                                                            })}
                                                        </span>
                                                    ) : null}
                                                </span>
                                                <span className="mt-auto flex items-center justify-end gap-1 pt-1 text-xs font-medium text-stone-500 group-hover:text-stone-800 dark:group-hover:text-stone-100">
                                                    {t("productionStudio.open")}
                                                    <ArrowRight className="size-3.5" />
                                                </span>
                                            </button>
                                            {isTauri() ? (
                                                <Button
                                                    size="small"
                                                    icon={<FolderOpen className="size-3.5" />}
                                                    onClick={() => {
                                                        void openProductionFolder(script.id).catch((error) => {
                                                            message.error(
                                                                error instanceof Error ? error.message : t("productionStudio.openFolderFailed"),
                                                            );
                                                        });
                                                    }}
                                                >
                                                    {t("productionStudio.openFolder")}
                                                </Button>
                                            ) : null}
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                    ) : (
                        <EmptyState
                            className="py-20"
                            description={
                                query ? t("productionStudio.noMatch") : t("productionStudio.empty")
                            }
                        >
                            <button
                                type="button"
                                className="text-sm text-stone-600 underline dark:text-stone-300"
                                onClick={() => {
                                    message.info(t("productionStudio.goScriptsHint"));
                                    navigate("/scripts");
                                }}
                            >
                                {t("productionStudio.goScripts")}
                            </button>
                        </EmptyState>
                    )}
                </div>
            </main>
        </div>
    );
}
