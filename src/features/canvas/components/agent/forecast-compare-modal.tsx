import { useEffect, useState } from "react";
import { Modal, Spin } from "antd";
import { useTranslation } from "react-i18next";

import type { CanvasTheme } from "@canvas/lib/canvas-theme";

export type ForecastBranch = {
    id: string;
    title: string;
    beats?: string[];
    characterDecisions?: string[];
    risks?: string[];
    intentFit?: string;
};

export function ForecastCompareModal({
    open,
    theme,
    loading,
    branches,
    error,
    onCancel,
    onSelect,
}: {
    open: boolean;
    theme: CanvasTheme;
    loading?: boolean;
    branches: ForecastBranch[];
    error?: string | null;
    onCancel: () => void;
    onSelect: (branchId: string) => void;
}) {
    const { t } = useTranslation();
    const [picked, setPicked] = useState<string>("");

    useEffect(() => {
        if (!open) return;
        setPicked(branches[0]?.id || "");
    }, [open, branches]);

    return (
        <Modal
            open={open}
            title={t("agent.creative.forecastModalTitle")}
            okText={t("agent.creative.forecastModalOk")}
            cancelText={t("common.cancel", { defaultValue: "Cancel" })}
            onCancel={onCancel}
            onOk={() => {
                if (!picked) return;
                onSelect(picked);
            }}
            okButtonProps={{ disabled: !picked || loading }}
            width={Math.min(920, typeof window !== "undefined" ? window.innerWidth - 48 : 920)}
            destroyOnHidden
        >
            {loading ? (
                <div className="flex justify-center py-10">
                    <Spin />
                </div>
            ) : error ? (
                <p className="text-sm" style={{ color: theme.node.muted }}>
                    {error}
                </p>
            ) : !branches.length ? (
                <p className="text-sm" style={{ color: theme.node.muted }}>
                    {t("agent.creative.forecastModalEmpty")}
                </p>
            ) : (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {branches.map((b) => {
                        const active = picked === b.id;
                        return (
                            <button
                                key={b.id}
                                type="button"
                                className="rounded-lg border p-3 text-left transition"
                                style={{
                                    borderColor: active ? theme.node.text : `${theme.node.stroke}88`,
                                    background: active ? theme.toolbar.activeBg : "transparent",
                                    color: theme.node.text,
                                }}
                                onClick={() => setPicked(b.id)}
                            >
                                <div className="mb-1 text-sm font-medium">
                                    {b.id} · {b.title}
                                </div>
                                <div className="space-y-1 text-[11px] leading-4 opacity-80">
                                    {(b.beats || []).length ? <p>{t("agent.creative.forecastBeats")}: {(b.beats || []).join(" / ")}</p> : null}
                                    {(b.risks || []).length ? <p>{t("agent.creative.forecastRisks")}: {(b.risks || []).join("；")}</p> : null}
                                    {b.intentFit ? <p>{t("agent.creative.forecastFit")}: {b.intentFit}</p> : null}
                                </div>
                            </button>
                        );
                    })}
                </div>
            )}
        </Modal>
    );
}
