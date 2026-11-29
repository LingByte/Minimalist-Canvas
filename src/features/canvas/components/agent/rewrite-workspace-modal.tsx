import { Modal, Spin } from "antd";
import { useTranslation } from "react-i18next";

import type { CanvasTheme } from "@canvas/lib/canvas-theme";

export function RewriteWorkspaceModal({
    open,
    theme,
    loading,
    chapterNumber,
    before,
    after,
    diff,
    error,
    onCancel,
    onCommit,
    onDiscard,
}: {
    open: boolean;
    theme: CanvasTheme;
    loading?: boolean;
    chapterNumber?: number;
    before?: string;
    after?: string;
    diff?: string;
    error?: string | null;
    onCancel: () => void;
    onCommit: () => void;
    onDiscard: () => void;
}) {
    const { t } = useTranslation();

    return (
        <Modal
            open={open}
            title={t("agent.creative.rewriteModalTitle", { n: chapterNumber || "?" })}
            onCancel={onCancel}
            width={Math.min(980, typeof window !== "undefined" ? window.innerWidth - 40 : 980)}
            destroyOnHidden
            footer={
                <div className="flex flex-wrap justify-end gap-2">
                    <button
                        type="button"
                        className="rounded-md border px-3 py-1.5 text-xs"
                        style={{ borderColor: theme.node.stroke, color: theme.node.muted }}
                        onClick={onCancel}
                    >
                        {t("common.cancel", { defaultValue: "Cancel" })}
                    </button>
                    <button
                        type="button"
                        className="rounded-md border px-3 py-1.5 text-xs"
                        style={{ borderColor: theme.node.stroke, color: theme.node.text }}
                        disabled={loading || Boolean(error)}
                        onClick={onDiscard}
                    >
                        {t("agent.creative.rewriteDiscard")}
                    </button>
                    <button
                        type="button"
                        className="rounded-md border px-3 py-1.5 text-xs font-medium"
                        style={{ borderColor: theme.node.text, color: theme.node.text, background: theme.toolbar.activeBg }}
                        disabled={loading || Boolean(error)}
                        onClick={onCommit}
                    >
                        {t("agent.creative.rewriteCommit")}
                    </button>
                </div>
            }
        >
            {loading ? (
                <div className="flex justify-center py-10">
                    <Spin />
                </div>
            ) : error ? (
                <p className="text-sm" style={{ color: theme.node.muted }}>
                    {error}
                </p>
            ) : (
                <div className="space-y-3">
                    <p className="text-xs opacity-70">{t("agent.creative.rewriteModalHint")}</p>
                    <div className="grid gap-3 md:grid-cols-2">
                        <pre
                            className="max-h-[40vh] overflow-auto rounded-md border p-2 text-[11px] leading-4 whitespace-pre-wrap"
                            style={{ borderColor: `${theme.node.stroke}66`, color: theme.node.muted }}
                        >
                            {before || "—"}
                        </pre>
                        <pre
                            className="max-h-[40vh] overflow-auto rounded-md border p-2 text-[11px] leading-4 whitespace-pre-wrap"
                            style={{ borderColor: `${theme.node.stroke}66`, color: theme.node.text }}
                        >
                            {after || "—"}
                        </pre>
                    </div>
                    {diff ? (
                        <pre
                            className="max-h-[24vh] overflow-auto rounded-md border p-2 font-mono text-[10px] leading-4"
                            style={{ borderColor: `${theme.node.stroke}44`, color: theme.node.muted }}
                        >
                            {diff}
                        </pre>
                    ) : null}
                </div>
            )}
        </Modal>
    );
}
