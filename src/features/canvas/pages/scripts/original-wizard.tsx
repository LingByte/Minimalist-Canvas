import { useMemo, useState } from "react";
import { Button, Segmented } from "antd";
import { Check, ChevronLeft } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { EPISODES_BY_LENGTH, SCRIPT_CATALOG, type EpisodeLength, type ScriptCatalogFacet } from "@canvas/lib/scripts/catalog-tags";
import { saveOriginalBootstrap } from "@canvas/lib/scripts/original-bootstrap";
import { cn } from "@canvas/lib/utils";

type StepId = ScriptCatalogFacet | "length";

const STEP_IDS: StepId[] = ["plot", "theme", "era", "audience", "identity", "length"];

export default function ScriptOriginalWizardPage() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const [stepIndex, setStepIndex] = useState(0);
    const [plot, setPlot] = useState("");
    const [theme, setTheme] = useState("");
    const [era, setEra] = useState("");
    const [audience, setAudience] = useState("");
    const [identity, setIdentity] = useState("");
    const [episodeLength, setEpisodeLength] = useState<EpisodeLength>("short");

    const stepId = STEP_IDS[stepIndex]!;
    const selected: Record<ScriptCatalogFacet, string> = useMemo(
        () => ({ plot, theme, era, audience, identity }),
        [audience, era, identity, plot, theme],
    );

    const allTagsReady = Boolean(plot && theme && era && audience && identity);
    const canNext = stepId === "length" || Boolean(selected[stepId]);

    const pick = (id: ScriptCatalogFacet, value: string) => {
        switch (id) {
            case "plot":
                setPlot(value);
                break;
            case "theme":
                setTheme(value);
                break;
            case "era":
                setEra(value);
                break;
            case "audience":
                setAudience(value);
                break;
            case "identity":
                setIdentity(value);
                break;
        }
        // Advance after a pick so users don't stall mid-wizard.
        if (stepIndex < STEP_IDS.length - 1 && STEP_IDS[stepIndex] === id) {
            window.setTimeout(() => setStepIndex((i) => Math.min(STEP_IDS.length - 1, i + 1)), 0);
        }
    };

    const startGenerate = () => {
        if (!allTagsReady) return;
        saveOriginalBootstrap({ plot, theme, era, audience, identity, episodeLength });
        navigate("/scripts/original/create");
    };

    return (
        <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background text-foreground">
            <div className="mx-auto flex h-full min-h-0 w-full max-w-6xl flex-1 overflow-hidden p-3 sm:p-5">
                <div className="flex min-h-0 flex-1 overflow-hidden rounded-2xl border border-stone-200/80 bg-white/90 shadow-sm dark:border-stone-700/80 dark:bg-stone-900/60">
                    <aside className="flex w-52 shrink-0 flex-col border-r border-stone-200/80 sm:w-60 dark:border-stone-700/80">
                        <div className="border-b border-stone-200/80 px-4 py-3 dark:border-stone-700/80">
                            <button
                                type="button"
                                className="inline-flex items-center gap-1 text-sm text-stone-500 hover:text-stone-800 dark:hover:text-stone-100"
                                onClick={() => navigate("/scripts")}
                            >
                                <ChevronLeft className="size-4" />
                                {t("scriptsLibrary.back")}
                            </button>
                            <div className="mt-2 font-semibold">{t("scriptsLibrary.wizard.title")}</div>
                            <p className="mt-1 text-xs leading-relaxed text-stone-500">{t("scriptsLibrary.wizard.intro")}</p>
                        </div>
                        <ol className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-3">
                            {STEP_IDS.map((id, index) => {
                                const done =
                                    index < stepIndex ||
                                    (id !== "length" && Boolean(selected[id]) && index <= stepIndex);
                                const active = index === stepIndex;
                                return (
                                    <li key={id}>
                                        <button
                                            type="button"
                                            onClick={() => setStepIndex(index)}
                                            className={cn("mc-step-nav", active && "is-active", done && "is-done")}
                                        >
                                            <span className="mc-step-nav-index">
                                                {done && !active ? <Check className="size-3.5" /> : index + 1}
                                            </span>
                                            <span className="truncate">{t(`scriptsLibrary.wizard.steps.${id}`)}</span>
                                        </button>
                                    </li>
                                );
                            })}
                        </ol>
                    </aside>

                    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                        <div className="min-h-0 flex-1 overflow-y-auto p-5 sm:p-7">
                            <div className="font-mono text-xs tracking-wide text-stone-400">
                                {String(stepIndex + 1).padStart(2, "0")}
                            </div>
                            <h2 className="mt-1 text-2xl font-semibold tracking-tight">
                                {t(`scriptsLibrary.wizard.steps.${stepId}`)}
                            </h2>
                            <p className="mt-1 text-sm text-stone-500">{t(`scriptsLibrary.wizard.hints.${stepId}`)}</p>

                            {stepId !== "length" ? (
                                <div className="mt-8 flex flex-wrap gap-2">
                                    {SCRIPT_CATALOG[stepId].map((value) => {
                                        const on = selected[stepId] === value;
                                        return (
                                            <button
                                                key={value}
                                                type="button"
                                                onClick={() => pick(stepId, value)}
                                                className={cn("mc-choice-chip", on && "is-active")}
                                            >
                                                {value}
                                            </button>
                                        );
                                    })}
                                </div>
                            ) : (
                                <div className="mt-8 space-y-3">
                                    <div className="text-sm font-medium">{t("scriptsLibrary.wizard.episodeLength")}</div>
                                    <Segmented<EpisodeLength>
                                        value={episodeLength}
                                        onChange={setEpisodeLength}
                                        options={[
                                            {
                                                value: "short",
                                                label: `${t("scriptsLibrary.wizard.length.short")} · ${EPISODES_BY_LENGTH.short}`,
                                            },
                                            {
                                                value: "long",
                                                label: `${t("scriptsLibrary.wizard.length.long")} · ${EPISODES_BY_LENGTH.long}`,
                                            },
                                        ]}
                                    />
                                    <p className="text-sm text-stone-500">{t("scriptsLibrary.wizard.lengthHint")}</p>
                                    {!allTagsReady ? (
                                        <p className="text-xs text-amber-600 dark:text-amber-400">{t("scriptsLibrary.wizard.needAllTags")}</p>
                                    ) : null}
                                </div>
                            )}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-200/80 px-5 py-3 sm:px-7 dark:border-stone-700/80">
                            <div className="flex min-w-0 flex-wrap gap-1.5">
                                {(
                                    [
                                        ["plot", plot],
                                        ["theme", theme],
                                        ["era", era],
                                        ["audience", audience],
                                        ["identity", identity],
                                    ] as const
                                ).map(([key, value]) =>
                                    value ? (
                                        <span key={key} className="mc-choice-chip is-active !px-2 !py-0.5 !text-xs">
                                            {t(`scriptsLibrary.wizard.steps.${key}`)} · {value}
                                        </span>
                                    ) : null,
                                )}
                            </div>
                            <div className="flex shrink-0 gap-2">
                                <Button disabled={stepIndex === 0} onClick={() => setStepIndex((i) => Math.max(0, i - 1))}>
                                    {t("scriptsLibrary.wizard.prev")}
                                </Button>
                                {stepIndex < STEP_IDS.length - 1 ? (
                                    <Button type="primary" disabled={!canNext} onClick={() => setStepIndex((i) => i + 1)}>
                                        {t("scriptsLibrary.wizard.next")}
                                    </Button>
                                ) : (
                                    <Button type="primary" disabled={!allTagsReady} onClick={startGenerate}>
                                        {t("scriptsLibrary.wizard.generate")}
                                    </Button>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
