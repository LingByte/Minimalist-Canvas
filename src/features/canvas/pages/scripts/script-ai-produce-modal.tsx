import { useEffect, useMemo, useState } from "react";
import { App, Button, Input, Modal, Segmented } from "antd";
import { Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";

import { ModelPicker } from "@canvas/components/model-picker";
import { resolveAdaptEpisodeSkills, resolveAdaptOutlineSkills, resolveBoundSkills } from "@canvas/lib/skill-slots/resolve";
import type { ScriptAiMode, ScriptRecord } from "@canvas/lib/scripts/types";
import { generateScriptText, hasAdaptOutline, isAdaptScript, mergeGeneratedContent } from "@canvas/lib/scripts/generate-script";
import { ensureAdaptExcerpt } from "@canvas/lib/scripts/ensure-adapt-excerpt";
import { useBuiltinSkillStore } from "@canvas/stores/use-builtin-skill-store";
import { selectableModelsByCapability, useConfigStore, useEffectiveConfig } from "@canvas/stores/use-config-store";
import { useSkillSlotStore } from "@canvas/stores/use-skill-slot-store";
import { ScriptMarkdown } from "./script-markdown";

type ScriptAiProduceModalProps = {
    open: boolean;
    script: Pick<ScriptRecord, "title" | "content" | "workspace" | "source">;
    onClose: () => void;
    onApplied: (
        content: string,
        meta: { model: string; skillNames: string[]; mode: ScriptAiMode; asOutline?: boolean },
    ) => void | Promise<void>;
};

export function ScriptAiProduceModal({ open, script, onClose, onApplied }: ScriptAiProduceModalProps) {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const config = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const loadSkills = useBuiltinSkillStore((state) => state.load);
    const skillsAll = useBuiltinSkillStore((state) => state.skills);
    const skillBindings = useSkillSlotStore((state) => state.bindings);

    const textModels = useMemo(() => selectableModelsByCapability(config, "text"), [config]);

    const [model, setModel] = useState("");
    const [mode, setMode] = useState<ScriptAiMode>("generate");
    const [instruction, setInstruction] = useState("");
    const [busy, setBusy] = useState(false);
    const [preview, setPreview] = useState("");

    useEffect(() => {
        if (!open) return;
        void loadSkills();
        const preferred = script.workspace?.preferredModel || config.textModel || textModels[0] || "";
        setModel(preferred);
        setMode(script.content.trim() ? "continue" : "generate");
        setInstruction(script.workspace?.idea || "");
        setPreview("");
        setBusy(false);
    }, [open, loadSkills, script.content, script.workspace?.idea, script.workspace?.preferredModel, config.textModel, textModels]);

    const adapting = isAdaptScript(script);
    const asOutlineNext =
        mode === "generate" &&
        !script.content.trim() &&
        (adapting ? !hasAdaptOutline(script.workspace?.outline) : !script.workspace?.outline?.trim());
    const boundSkills = useMemo(() => {
        if (adapting) {
            return asOutlineNext
                ? resolveAdaptOutlineSkills(skillBindings, skillsAll)
                : resolveAdaptEpisodeSkills(skillBindings, skillsAll);
        }
        if (mode === "generate" && asOutlineNext) {
            return resolveBoundSkills("original.outline", skillBindings, skillsAll);
        }
        if (mode === "generate" || mode === "continue") {
            return resolveBoundSkills("original.episodes", skillBindings, skillsAll);
        }
        // revise: prefer episodes skill, fall back to outline
        const episodes = resolveBoundSkills("original.episodes", skillBindings, skillsAll);
        return episodes.length ? episodes : resolveBoundSkills("original.outline", skillBindings, skillsAll);
    }, [adapting, asOutlineNext, mode, skillBindings, skillsAll]);

    const run = async () => {
        if (!model || !isAiConfigReady(config, model)) {
            openConfigDialog(true, "channels");
            message.warning(t("scriptsLibrary.aiNeedConfig"));
            return;
        }
        setBusy(true);
        setPreview("");
        try {
            const excerpt = adapting ? await ensureAdaptExcerpt(script.workspace) : "";
            const text = await generateScriptText({
                config,
                model,
                mode,
                instruction,
                skills: boundSkills,
                script: adapting
                    ? {
                          ...script,
                          workspace: {
                              ...script.workspace,
                              writingMode: "adapt",
                              referenceExcerpt: excerpt || script.workspace?.referenceExcerpt,
                          },
                      }
                    : script,
                onDelta: (delta) => setPreview(delta),
            });
            const asOutline = asOutlineNext;
            const merged = asOutline ? text : mergeGeneratedContent(mode === "generate" ? "continue" : mode, script.content, text);
            await onApplied(merged, {
                model,
                skillNames: boundSkills.map((skill) => skill.name),
                mode,
                asOutline,
            });
            message.success(t("scriptsLibrary.aiDone"));
            onClose();
        } catch (error) {
            if ((error as { name?: string })?.name === "AbortError") return;
            message.error(error instanceof Error ? error.message : t("scriptsLibrary.aiFailed"));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Modal
            title={
                <span className="inline-flex items-center gap-2">
                    <Sparkles className="size-4" />
                    {t("scriptsLibrary.aiTitle")}
                </span>
            }
            open={open}
            onCancel={() => !busy && onClose()}
            width={720}
            destroyOnHidden
            footer={[
                <Button key="cancel" disabled={busy} onClick={onClose}>
                    {t("common.cancel")}
                </Button>,
                <Button key="run" type="primary" loading={busy} icon={<Sparkles className="size-3.5" />} onClick={() => void run()}>
                    {t("scriptsLibrary.aiRun")}
                </Button>,
            ]}
        >
            <div className="space-y-4 pt-1">
                <div className="space-y-1.5">
                    <div className="text-xs font-medium text-stone-500">{t("scriptsLibrary.aiModel")}</div>
                    <ModelPicker
                        config={config}
                        value={model}
                        onChange={setModel}
                        capability="text"
                        fullWidth
                        onMissingConfig={() => openConfigDialog(true, "channels")}
                    />
                </div>

                <div className="space-y-1.5">
                    <div className="text-xs font-medium text-stone-500">{t("scriptsLibrary.aiMode")}</div>
                    <Segmented
                        block
                        value={mode}
                        onChange={(value) => setMode(value as ScriptAiMode)}
                        options={[
                            { label: t("scriptsLibrary.aiModes.generate"), value: "generate" },
                            { label: t("scriptsLibrary.aiModes.continue"), value: "continue" },
                            { label: t("scriptsLibrary.aiModes.revise"), value: "revise" },
                        ]}
                    />
                </div>

                <div className="space-y-1.5">
                    <div className="text-xs font-medium text-stone-500">{t("scriptsLibrary.aiInstruction")}</div>
                    <Input.TextArea
                        rows={4}
                        value={instruction}
                        placeholder={t("scriptsLibrary.aiInstructionPlaceholder")}
                        onChange={(event) => setInstruction(event.target.value)}
                        disabled={busy}
                    />
                </div>

                <div className="rounded-xl border border-stone-200 px-3 py-2.5 text-xs text-stone-500 dark:border-stone-700">
                    <div className="font-medium text-stone-700 dark:text-stone-200">{t("scriptsLibrary.aiBoundSkill")}</div>
                    <p className="mt-1">
                        {boundSkills[0]?.name || t("scriptsLibrary.wizard.skillUnbound")}
                        {" · "}
                        {adapting
                            ? t("config.skillBindings.slots.adaptConvert")
                            : asOutlineNext
                              ? t("config.skillBindings.slots.originalOutline")
                              : t("config.skillBindings.slots.originalEpisodes")}
                    </p>
                    <Button type="link" size="small" className="!px-0" disabled={busy} onClick={() => openConfigDialog(false, "skill-bindings")}>
                        {t("scriptsLibrary.wizard.openSkillBindings")}
                    </Button>
                </div>

                {busy || preview ? (
                    <div className="space-y-1.5">
                        <div className="text-xs font-medium text-stone-500">{t("scriptsLibrary.aiPreview")}</div>
                        <ScriptMarkdown
                            value={preview || t("scriptsLibrary.aiStreaming")}
                            streaming={busy}
                            className="max-h-48 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 dark:border-stone-700 dark:bg-stone-900/40"
                        />
                    </div>
                ) : null}
            </div>
        </Modal>
    );
}
