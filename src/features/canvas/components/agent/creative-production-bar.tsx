import { useState } from "react";
import { Popover, Tooltip } from "antd";
import { CircleHelp, Clapperboard, Settings2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { CanvasTheme } from "@canvas/lib/canvas-theme";
import type { HarnessActionId } from "@canvas/lib/creative-harness";

export type ProductionActionSpec = {
    action: HarnessActionId;
    labelKey: string;
};

const PRIMARY: ProductionActionSpec[] = [
    { action: "create_book", labelKey: "agent.creative.createBook" },
    { action: "write_chapters", labelKey: "agent.creative.writeNext" },
    { action: "review_chapter", labelKey: "agent.creative.review" },
    { action: "revise_chapter", labelKey: "agent.creative.revisePolish" },
];

const MORE: ProductionActionSpec[] = [
    { action: "resync_chapter_state", labelKey: "agent.creative.resync" },
    { action: "forecast_branches", labelKey: "agent.creative.forecast" },
    { action: "rewrite_chapter", labelKey: "agent.creative.rewriteChapter" },
    { action: "preview_rewrite_workspace", labelKey: "agent.creative.previewRewrite" },
    { action: "short_fiction_run", labelKey: "agent.creative.shortRun" },
    { action: "script_create", labelKey: "agent.creative.scriptCreate" },
    { action: "storyboard_create", labelKey: "agent.creative.storyboardCreate" },
    { action: "play_start", labelKey: "agent.creative.playStart" },
    { action: "generate_cover", labelKey: "agent.creative.cover" },
    { action: "revise_foundation", labelKey: "agent.creative.reviseFoundation" },
    { action: "import_story", labelKey: "agent.creative.importStory" },
    { action: "market_research", labelKey: "agent.creative.marketResearch" },
    { action: "export_manuscript", labelKey: "agent.creative.exportBook" },
    { action: "crew_roundtable", labelKey: "agent.creative.roundtable" },
    { action: "detect_aigc", labelKey: "agent.creative.detect" },
    { action: "style_analyze", labelKey: "agent.creative.styleAnalyze" },
    { action: "style_import", labelKey: "agent.creative.styleImport" },
    { action: "schedule_write", labelKey: "agent.creative.scheduleWrite" },
    { action: "analytics_snapshot", labelKey: "agent.creative.analytics" },
    { action: "import_chapters", labelKey: "agent.creative.importChapters" },
    { action: "imitation_create", labelKey: "agent.creative.imitationCreate" },
    { action: "fanfic_create", labelKey: "agent.creative.fanficCreate" },
    { action: "continuation_import", labelKey: "agent.creative.continuationImport" },
    { action: "ingest_material", labelKey: "agent.creative.ingestMaterial" },
    { action: "retrieve_material", labelKey: "agent.creative.retrieveMaterial" },
    { action: "play_revise", labelKey: "agent.creative.playRevise" },
    { action: "set_current_focus", labelKey: "agent.creative.currentFocus" },
    { action: "book_status", labelKey: "agent.creative.bookStatus" },
];

/** Compact toolbar control — opens action menu; never sits over the textarea. */
export function CreativeProductionMenu({
    theme,
    disabled,
    onAction,
    onOpenCrewSettings,
    onOpenReferenceLibrary,
}: {
    theme: CanvasTheme;
    disabled?: boolean;
    onAction: (action: HarnessActionId) => void;
    onOpenCrewSettings?: () => void;
    onOpenReferenceLibrary?: () => void;
}) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const skillItems = t("agent.creative.skillsHelpItems", { returnObjects: true });

    const runAction = (action: HarnessActionId) => {
        setOpen(false);
        onAction(action);
    };

    const menu = (
        <div className="w-[min(22rem,calc(100vw-2rem))] space-y-2 p-1">
            <div className="flex items-center justify-between gap-2 px-1">
                <div className="flex items-center gap-1 text-xs font-medium" style={{ color: theme.node.text }}>
                    {t("agent.creative.barLabel")}
                    <Popover
                        trigger="click"
                        placement="topLeft"
                        title={t("agent.creative.skillsHelpTitle")}
                        content={
                            <div className="max-w-sm space-y-1.5 text-xs leading-5">
                                <p style={{ color: theme.node.muted }}>{t("agent.creative.skillsHelpIntro")}</p>
                                <ul className="list-disc space-y-1 pl-4">
                                    {Array.isArray(skillItems)
                                        ? skillItems.map((item) => <li key={item}>{item}</li>)
                                        : null}
                                </ul>
                            </div>
                        }
                    >
                        <button
                            type="button"
                            className="grid size-5 place-items-center rounded-md opacity-70 transition hover:opacity-100"
                            aria-label={t("agent.creative.skillsHelpTitle")}
                            onClick={(event) => event.stopPropagation()}
                        >
                            <CircleHelp className="size-3.5" />
                        </button>
                    </Popover>
                </div>
                {onOpenCrewSettings ? (
                    <Tooltip title={t("agent.creative.crewSettings")}>
                        <button
                            type="button"
                            className="grid size-6 place-items-center rounded-md transition hover:bg-black/5 dark:hover:bg-white/10"
                            aria-label={t("agent.creative.crewSettings")}
                            onClick={() => {
                                setOpen(false);
                                onOpenCrewSettings();
                            }}
                        >
                            <Settings2 className="size-3.5" style={{ color: theme.node.muted }} />
                        </button>
                    </Tooltip>
                ) : null}
            </div>
            <div className="flex flex-wrap gap-1.5">
                {PRIMARY.map((item) => (
                    <button
                        key={item.action}
                        type="button"
                        disabled={disabled}
                        className="rounded-full border px-2.5 py-1 text-[11px] leading-4 disabled:opacity-40"
                        style={{ borderColor: theme.node.stroke, color: theme.node.text, background: theme.toolbar.activeBg }}
                        onClick={() => runAction(item.action)}
                    >
                        {t(item.labelKey)}
                    </button>
                ))}
                {onOpenReferenceLibrary ? (
                    <button
                        type="button"
                        disabled={disabled}
                        className="rounded-full border px-2.5 py-1 text-[11px] leading-4 disabled:opacity-40"
                        style={{ borderColor: theme.node.stroke, color: theme.node.text, background: theme.toolbar.activeBg }}
                        onClick={() => {
                            setOpen(false);
                            onOpenReferenceLibrary();
                        }}
                    >
                        {t("agent.creative.refFromLibrary")}
                    </button>
                ) : null}
            </div>
            <div className="flex flex-wrap gap-1.5">
                {MORE.map((item) => (
                    <button
                        key={item.action}
                        type="button"
                        disabled={disabled}
                        className="rounded-full border px-2 py-0.5 text-[10px] leading-4 opacity-80 disabled:opacity-40"
                        style={{ borderColor: `${theme.node.stroke}66`, color: theme.node.muted }}
                        onClick={() => runAction(item.action)}
                    >
                        {t(item.labelKey)}
                    </button>
                ))}
            </div>
        </div>
    );

    return (
        <Popover trigger="click" placement="topLeft" open={open} onOpenChange={setOpen} content={menu}>
            <button
                type="button"
                disabled={disabled}
                className="inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium disabled:opacity-40"
                style={{ borderColor: `${theme.node.stroke}88`, color: theme.node.text, background: theme.toolbar.activeBg }}
                aria-label={t("agent.creative.barLabel")}
            >
                <Clapperboard className="size-3.5 opacity-80" />
                {t("agent.creative.barLabel")}
            </button>
        </Popover>
    );
}

/** @deprecated Prefer CreativeProductionMenu in the composer toolbar. */
export function CreativeProductionBar(props: {
    theme: CanvasTheme;
    disabled?: boolean;
    onAction: (action: HarnessActionId) => void;
    onOpenCrewSettings?: () => void;
    onOpenReferenceLibrary?: () => void;
}) {
    return (
        <div className="px-0.5 py-1">
            <CreativeProductionMenu {...props} />
        </div>
    );
}
