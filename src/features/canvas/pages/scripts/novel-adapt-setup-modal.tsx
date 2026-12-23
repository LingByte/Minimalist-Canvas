import { useEffect, useState } from "react";
import { Input, Modal, Segmented } from "antd";
import { useTranslation } from "react-i18next";

import { EPISODES_BY_LENGTH, type EpisodeLength } from "@canvas/lib/scripts/catalog-tags";
import type { NovelAdaptParams } from "@canvas/lib/scripts/import-novel-script";

type NovelAdaptSetupModalProps = {
    open: boolean;
    bookName: string;
    busy?: boolean;
    onCancel: () => void;
    onConfirm: (params: NovelAdaptParams) => void;
};

export function NovelAdaptSetupModal({ open, bookName, busy, onCancel, onConfirm }: NovelAdaptSetupModalProps) {
    const { t } = useTranslation();
    const [episodeLength, setEpisodeLength] = useState<EpisodeLength>("long");
    const [genre, setGenre] = useState("");
    const [adaptationMode, setAdaptationMode] = useState<NovelAdaptParams["adaptationMode"]>("core");

    useEffect(() => {
        if (!open) return;
        setEpisodeLength("long");
        setGenre("");
        setAdaptationMode("core");
    }, [open, bookName]);

    return (
        <Modal
            title={t("scriptsLibrary.adaptSetupTitle", { name: bookName })}
            open={open}
            onCancel={() => !busy && onCancel()}
            onOk={() =>
                onConfirm({
                    episodeLength,
                    episodes: EPISODES_BY_LENGTH[episodeLength],
                    genre: genre.trim() || undefined,
                    adaptationMode,
                })
            }
            confirmLoading={busy}
            okText={t("scriptsLibrary.adaptSetupConfirm")}
            destroyOnHidden
        >
            <div className="space-y-4 pt-1">
                <p className="text-sm leading-6 text-stone-500">{t("scriptsLibrary.adaptSetupHint")}</p>
                <div className="space-y-1.5">
                    <div className="text-xs font-medium text-stone-500">{t("scriptsLibrary.wizard.episodeLength")}</div>
                    <Segmented
                        block
                        value={episodeLength}
                        onChange={(value) => setEpisodeLength(value as EpisodeLength)}
                        options={[
                            { label: `${t("scriptsLibrary.wizard.length.short")} · ${EPISODES_BY_LENGTH.short}`, value: "short" },
                            { label: `${t("scriptsLibrary.adaptLength.medium")} · ${EPISODES_BY_LENGTH.medium}`, value: "medium" },
                            { label: `${t("scriptsLibrary.wizard.length.long")} · ${EPISODES_BY_LENGTH.long}`, value: "long" },
                        ]}
                    />
                </div>
                <div className="space-y-1.5">
                    <div className="text-xs font-medium text-stone-500">{t("scriptsLibrary.adaptGenre")}</div>
                    <Input
                        value={genre}
                        placeholder={t("scriptsLibrary.adaptGenrePlaceholder")}
                        onChange={(event) => setGenre(event.target.value)}
                    />
                </div>
                <div className="space-y-1.5">
                    <div className="text-xs font-medium text-stone-500">{t("scriptsLibrary.adaptMode")}</div>
                    <Segmented
                        block
                        value={adaptationMode}
                        onChange={(value) => setAdaptationMode(value as NovelAdaptParams["adaptationMode"])}
                        options={[
                            { label: t("scriptsLibrary.adaptModes.faithful"), value: "faithful" },
                            { label: t("scriptsLibrary.adaptModes.core"), value: "core" },
                            { label: t("scriptsLibrary.adaptModes.reframe"), value: "reframe" },
                        ]}
                    />
                </div>
            </div>
        </Modal>
    );
}
