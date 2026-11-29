import { useState } from "react";
import { Input, Modal } from "antd";
import { useTranslation } from "react-i18next";

export type BriefCreateBookRequest = {
    title: string;
    genre: string;
    brief: string;
};

export function BriefCreateBookModal({
    open,
    onCancel,
    onConfirm,
}: {
    open: boolean;
    onCancel: () => void;
    onConfirm: (req: BriefCreateBookRequest) => void;
}) {
    const { t } = useTranslation();
    const [title, setTitle] = useState("");
    const [genre, setGenre] = useState("");
    const [brief, setBrief] = useState("");

    return (
        <Modal
            open={open}
            title={t("agent.creative.briefModalTitle")}
            okText={t("agent.creative.briefModalOk")}
            cancelText={t("common.cancel", { defaultValue: "Cancel" })}
            onCancel={onCancel}
            onOk={() => {
                const trimmed = brief.trim();
                if (!trimmed) return;
                onConfirm({
                    title: title.trim() || t("agent.creative.briefDefaultTitle"),
                    genre: genre.trim() || t("agent.creative.briefDefaultGenre"),
                    brief: trimmed,
                });
                setBrief("");
            }}
            okButtonProps={{ disabled: !brief.trim() }}
            destroyOnHidden
            width={560}
        >
            <p className="mb-3 text-xs opacity-70">{t("agent.creative.briefModalHint")}</p>
            <div className="space-y-3">
                <Input
                    placeholder={t("agent.creative.briefTitlePlaceholder")}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                />
                <Input
                    placeholder={t("agent.creative.briefGenrePlaceholder")}
                    value={genre}
                    onChange={(e) => setGenre(e.target.value)}
                />
                <Input.TextArea
                    rows={10}
                    placeholder={t("agent.creative.briefBodyPlaceholder")}
                    value={brief}
                    onChange={(e) => setBrief(e.target.value)}
                />
            </div>
        </Modal>
    );
}
