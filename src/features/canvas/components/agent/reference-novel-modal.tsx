import { useEffect, useMemo, useState } from "react";
import { Input, Modal, Radio, Select, Space, Spin, Typography } from "antd";
import { useTranslation } from "react-i18next";

import type { ReferencePurpose } from "@canvas/lib/creative-harness";
import { inspectLibraryBook } from "@canvas/lib/creative-harness/library-reference";
import { listLocalNovels, type LocalNovel } from "@canvas/services/novel-library";
import { isTauri } from "@canvas/services/fs-store";

export type ReferenceNovelBindRequest = {
    libraryPath: string;
    purpose: ReferencePurpose;
    title?: string;
    maxChapters?: number;
    fanficMode?: string;
    strategy?: "head" | "spread" | "range";
    fullIndex?: boolean;
};

const PURPOSES: Array<{ value: ReferencePurpose; labelKey: string }> = [
    { value: "style", labelKey: "agent.creative.refPurpose.style" },
    { value: "material", labelKey: "agent.creative.refPurpose.material" },
    { value: "chapters", labelKey: "agent.creative.refPurpose.chapters" },
    { value: "canon", labelKey: "agent.creative.refPurpose.canon" },
    { value: "import_story", labelKey: "agent.creative.refPurpose.importStory" },
    { value: "imitation", labelKey: "agent.creative.refPurpose.imitation" },
    { value: "fanfic", labelKey: "agent.creative.refPurpose.fanfic" },
    { value: "continuation", labelKey: "agent.creative.refPurpose.continuation" },
];

export function ReferenceNovelModal({
    open,
    onCancel,
    onConfirm,
}: {
    open: boolean;
    onCancel: () => void;
    onConfirm: (req: ReferenceNovelBindRequest) => void;
}) {
    const { t } = useTranslation();
    const [loading, setLoading] = useState(false);
    const [novels, setNovels] = useState<LocalNovel[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [path, setPath] = useState<string>("");
    const [purpose, setPurpose] = useState<ReferencePurpose>("style");
    const [maxChapters, setMaxChapters] = useState(16);
    const [fanficMode, setFanficMode] = useState("canon");
    const [query, setQuery] = useState("");
    const [totalChapters, setTotalChapters] = useState<number | null>(null);
    const [inspecting, setInspecting] = useState(false);

    useEffect(() => {
        if (!open) return;
        if (!isTauri()) {
            setError(t("agent.creative.refDesktopOnly"));
            setNovels([]);
            return;
        }
        setLoading(true);
        setError(null);
        void listLocalNovels()
            .then((items) => {
                setNovels(items);
                if (!path && items[0]) setPath(items[0].path);
            })
            .catch((err) => {
                setError(err instanceof Error ? err.message : String(err));
                setNovels([]);
            })
            .finally(() => setLoading(false));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    useEffect(() => {
        if (!open || !path || !isTauri()) {
            setTotalChapters(null);
            return;
        }
        let cancelled = false;
        setInspecting(true);
        void inspectLibraryBook(path)
            .then((book) => {
                if (!cancelled) setTotalChapters(book.chapters.length);
            })
            .catch(() => {
                if (!cancelled) setTotalChapters(null);
            })
            .finally(() => {
                if (!cancelled) setInspecting(false);
            });
        return () => {
            cancelled = true;
        };
    }, [open, path]);

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return novels;
        return novels.filter((n) => n.name.toLowerCase().includes(q) || n.path.toLowerCase().includes(q));
    }, [novels, query]);

    const selected = novels.find((n) => n.path === path);
    const isLong = (totalChapters || 0) >= 80;
    const fullIndexDefault = purpose === "material" || purpose === "chapters";

    return (
        <Modal
            open={open}
            title={t("agent.creative.refModalTitle")}
            okText={t("agent.creative.refBind")}
            cancelText={t("common.cancel", { defaultValue: "取消" })}
            onCancel={onCancel}
            onOk={() => {
                if (!path) return;
                onConfirm({
                    libraryPath: path,
                    purpose,
                    title: selected?.name,
                    maxChapters,
                    fanficMode: purpose === "fanfic" ? fanficMode : undefined,
                    strategy: purpose === "continuation" ? "head" : "spread",
                    fullIndex: fullIndexDefault,
                });
            }}
            okButtonProps={{ disabled: !path || Boolean(error) }}
            destroyOnHidden
            width={560}
        >
            <Typography.Paragraph type="secondary" className="!mb-3 text-xs">
                {t("agent.creative.refModalIntro")}
            </Typography.Paragraph>
            {loading ? (
                <div className="flex justify-center py-8">
                    <Spin />
                </div>
            ) : error ? (
                <Typography.Text type="danger">{error}</Typography.Text>
            ) : (
                <Space direction="vertical" className="w-full" size="middle">
                    <div>
                        <div className="mb-1 text-xs opacity-70">{t("agent.creative.refPickBook")}</div>
                        <Input
                            allowClear
                            placeholder={t("agent.creative.refSearch")}
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            className="mb-2"
                        />
                        <Select
                            className="w-full"
                            showSearch
                            optionFilterProp="label"
                            value={path || undefined}
                            onChange={setPath}
                            options={filtered.map((n) => ({
                                value: n.path,
                                label: `${n.name} (${n.ext || "file"})`,
                            }))}
                            placeholder={t("agent.creative.refPickBook")}
                        />
                        <div className="mt-1 text-[11px] opacity-60">
                            {inspecting
                                ? t("agent.creative.refInspecting")
                                : totalChapters != null
                                  ? t("agent.creative.refChapterCount", { count: totalChapters })
                                  : null}
                        </div>
                    </div>
                    {isLong ? (
                        <Typography.Paragraph className="!mb-0 rounded-md border px-2 py-1.5 text-[11px] leading-5" type="secondary">
                            {t("agent.creative.refLongBookTip")}
                        </Typography.Paragraph>
                    ) : null}
                    <div>
                        <div className="mb-1 text-xs opacity-70">{t("agent.creative.refPurposeLabel")}</div>
                        <Radio.Group
                            value={purpose}
                            onChange={(e) => setPurpose(e.target.value)}
                            className="flex flex-col gap-1"
                        >
                            {PURPOSES.map((item) => (
                                <Radio key={item.value} value={item.value}>
                                    {t(item.labelKey)}
                                </Radio>
                            ))}
                        </Radio.Group>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                        {!fullIndexDefault ? (
                            <div>
                                <div className="mb-1 text-xs opacity-70">{t("agent.creative.refMaxChapters")}</div>
                                <Select
                                    value={maxChapters}
                                    onChange={setMaxChapters}
                                    options={[8, 16, 24, 40].map((n) => ({ value: n, label: String(n) }))}
                                    style={{ width: 96 }}
                                />
                            </div>
                        ) : (
                            <Typography.Text className="text-[11px] opacity-70">
                                {t("agent.creative.refFullIndexHint")}
                            </Typography.Text>
                        )}
                        {purpose === "fanfic" ? (
                            <div>
                                <div className="mb-1 text-xs opacity-70">{t("agent.creative.refFanficMode")}</div>
                                <Select
                                    value={fanficMode}
                                    onChange={setFanficMode}
                                    options={["canon", "au", "ooc", "cp"].map((m) => ({
                                        value: m,
                                        label: t(`agent.creative.fanficModes.${m}`, { defaultValue: m }),
                                    }))}
                                    style={{ width: 120 }}
                                />
                            </div>
                        ) : null}
                    </div>
                </Space>
            )}
        </Modal>
    );
}
