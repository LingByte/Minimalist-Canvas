import { useEffect, useMemo, useState } from "react";
import { Button, Input, Spin } from "antd";
import { CheckCircle2, CircleDashed, FileText, LoaderCircle, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";

import { buildEpisodeSlots, type EpisodeSlot } from "@canvas/lib/scripts/episode-slots";
import { cn } from "@canvas/lib/utils";
import { ScriptMarkdown } from "./script-markdown";

type ScriptEpisodeWorkspaceProps = {
    content: string;
    outline?: string;
    outlineReady?: boolean;
    plannedTotal?: number;
    progressLabel?: string;
    progressText?: string;
    liveStreamText?: string;
    busy?: boolean;
    previewMode?: "preview" | "source";
    onOutlineChange?: (value: string) => void;
    onEpisodeChange?: (number: number, text: string) => void;
    onWriteEpisodes?: () => void;
    onRegenerateOutline?: () => void;
    onStop?: () => void;
    /** Force selecting outline when outline just became ready. */
    preferOutline?: boolean;
};

function StatusIcon({ status }: { status: EpisodeSlot["status"] }) {
    if (status === "done") return <CheckCircle2 className="size-3.5 text-emerald-600" />;
    if (status === "writing") return <LoaderCircle className="size-3.5 animate-spin text-stone-700 dark:text-stone-200" />;
    return <CircleDashed className="size-3.5 text-stone-400" />;
}

export function ScriptEpisodeWorkspace(props: ScriptEpisodeWorkspaceProps) {
    const { t } = useTranslation();
    const slots = useMemo(
        () =>
            buildEpisodeSlots({
                content: props.content,
                plannedTotal: props.plannedTotal,
                progressLabel: props.progressLabel,
            }),
        [props.content, props.plannedTotal, props.progressLabel],
    );
    const outlineText = (props.outline || "").trim();
    const streamingOutline = Boolean(props.busy && !(props.content || "").trim() && (props.liveStreamText || "").trim());
    const canOpenOutline =
        Boolean(outlineText) || streamingOutline || Boolean(props.onWriteEpisodes) || Boolean(props.onRegenerateOutline);
    const firstDone = slots.find((slot) => slot.status === "done")?.number;
    const firstWriting = slots.find((slot) => slot.status === "writing")?.number;
    const [selected, setSelected] = useState<number | "outline">(() =>
        props.preferOutline || (canOpenOutline && !firstDone) ? "outline" : firstWriting || firstDone || 1,
    );

    useEffect(() => {
        if (props.preferOutline && canOpenOutline) {
            setSelected("outline");
            return;
        }
        if (selected === "outline") {
            if (canOpenOutline) return;
            setSelected(firstWriting || firstDone || 1);
            return;
        }
        const current = slots.find((slot) => slot.number === selected);
        if (current && current.status !== "pending") return;
        if (firstWriting) setSelected(firstWriting);
        else if (firstDone) setSelected(firstDone);
    }, [canOpenOutline, firstDone, firstWriting, props.preferOutline, selected, slots]);

    const viewingOutline = selected === "outline";
    const active = viewingOutline ? undefined : slots.find((slot) => slot.number === selected);
    const body = viewingOutline
        ? outlineText || props.liveStreamText || ""
        : active?.status === "writing" && props.liveStreamText
          ? props.liveStreamText
          : active?.text || "";

    return (
        <div className="flex h-full min-h-0 overflow-hidden rounded-2xl border border-stone-200/80 bg-white/90 dark:border-stone-700/80 dark:bg-stone-900/60">
            <aside className="flex w-48 shrink-0 flex-col border-r border-stone-200/80 sm:w-56 dark:border-stone-700/80">
                <div className="border-b border-stone-200/80 px-3 py-3 dark:border-stone-700/80">
                    <div className="text-sm font-semibold">{t("scriptsLibrary.episodes.title")}</div>
                    <p className="mt-1 text-xs leading-relaxed text-stone-500">{t("scriptsLibrary.episodes.hint")}</p>
                </div>
                <nav className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2">
                    {canOpenOutline ? (
                        <button
                            type="button"
                            onClick={() => setSelected("outline")}
                            className={cn("mc-episode-nav-item", viewingOutline && "is-active")}
                        >
                            <FileText className="size-3.5 shrink-0" />
                            <span className="min-w-0 flex-1 truncate font-medium">{t("scriptsLibrary.wizard.outlineLabel")}</span>
                        </button>
                    ) : null}
                    {slots.map((slot) => {
                        const isActive = !viewingOutline && slot.number === selected;
                        const disabled = slot.status === "pending" && !props.busy;
                        return (
                            <button
                                key={slot.number}
                                type="button"
                                disabled={disabled && slot.status === "pending"}
                                onClick={() => setSelected(slot.number)}
                                className={cn(
                                    "mc-episode-nav-item",
                                    isActive && "is-active",
                                    slot.status === "pending" && !isActive && "is-pending",
                                )}
                            >
                                <StatusIcon status={slot.status} />
                                <span className="min-w-0 flex-1 truncate font-medium">
                                    {t("scriptsLibrary.episodes.item", { n: slot.number })}
                                    {slot.title ? ` · ${slot.title}` : ""}
                                </span>
                                {slot.status === "writing" ? (
                                    <span className="text-xs">{t("scriptsLibrary.episodes.writing")}</span>
                                ) : slot.status === "done" ? (
                                    <span className="text-xs tabular-nums opacity-70">{slot.lines}</span>
                                ) : null}
                            </button>
                        );
                    })}
                </nav>
            </aside>

            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                {props.busy ? (
                    <div className="flex items-center gap-3 border-b border-stone-200/80 bg-stone-50 px-4 py-2.5 text-sm dark:border-stone-700/80 dark:bg-stone-900/80">
                        <Spin size="small" />
                        <div className="min-w-0 flex-1 truncate font-medium">{props.progressText}</div>
                        {props.onStop ? (
                            <Button size="small" danger onClick={props.onStop}>
                                {t("scriptsLibrary.wizard.stop")}
                            </Button>
                        ) : null}
                    </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-2 border-b border-stone-200/80 px-4 py-2.5 dark:border-stone-700/80">
                    <div className="min-w-0 flex-1">
                        <div className="font-semibold">
                            {viewingOutline
                                ? t("scriptsLibrary.wizard.outlineLabel")
                                : t("scriptsLibrary.episodes.item", { n: active?.number || 1 })}
                        </div>
                        <p className="text-xs text-stone-500">
                            {viewingOutline
                                ? t("scriptsLibrary.episodes.outlineHint")
                                : active?.status === "writing"
                                  ? t("scriptsLibrary.episodes.writing")
                                  : active?.status === "done"
                                    ? t("scriptsLibrary.episodes.doneLines", { count: active.lines })
                                    : t("scriptsLibrary.episodes.pending")}
                        </p>
                    </div>
                    {viewingOutline && !props.busy && props.onWriteEpisodes ? (
                        <Button type="primary" size="small" icon={<Sparkles className="size-3.5" />} onClick={props.onWriteEpisodes}>
                            {t("scriptsLibrary.wizard.writeEpisodes")}
                        </Button>
                    ) : null}
                    {viewingOutline && !props.busy && props.onRegenerateOutline ? (
                        <Button
                            type={outlineText ? "default" : "primary"}
                            size="small"
                            onClick={props.onRegenerateOutline}
                        >
                            {(props.outlineReady ?? Boolean(outlineText))
                                ? t("scriptsLibrary.wizard.regenerateOutline")
                                : t("scriptsLibrary.adaptStartOutline")}
                        </Button>
                    ) : null}
                </div>

                <div className="min-h-0 flex-1 p-3">
                    {props.previewMode === "source" && !props.busy ? (
                        <Input.TextArea
                            className="!h-full !resize-none"
                            value={body}
                            onChange={(event) => {
                                if (viewingOutline) props.onOutlineChange?.(event.target.value);
                                else if (active) props.onEpisodeChange?.(active.number, event.target.value);
                            }}
                        />
                    ) : (
                        <ScriptMarkdown
                            value={body || (props.busy ? t("scriptsLibrary.aiStreaming") : t("scriptsLibrary.emptyContent"))}
                            streaming={Boolean(props.busy)}
                            className="h-full rounded-xl border border-stone-200 px-4 py-3 dark:border-stone-700"
                        />
                    )}
                </div>
            </div>
        </div>
    );
}
