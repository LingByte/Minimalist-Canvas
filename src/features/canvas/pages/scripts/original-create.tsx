import { useEffect, useMemo, useRef, useState } from "react";
import { App, Button, Segmented, Spin } from "antd";
import { ArrowLeft, Sparkles } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { ModelPicker } from "@canvas/components/model-picker";
import {
    clearOriginalBootstrap,
    peekOriginalBootstrap,
    type OriginalBootstrap,
} from "@canvas/lib/scripts/original-bootstrap";
import { highestEpisodeNumber } from "@canvas/lib/scripts/episode-parse";
import { replaceEpisodeText } from "@canvas/lib/scripts/episode-slots";
import {
    generateScriptEpisodeBatch,
    generateScriptMeta,
    generateScriptOutline,
} from "@canvas/lib/scripts/generate-script";
import { EPISODE_BATCH_SIZE, titleFromOutline } from "@canvas/lib/scripts/prompts";
import type { ScriptRecord } from "@canvas/lib/scripts/types";
import { resolveBoundSkills } from "@canvas/lib/skill-slots/resolve";
import { useBuiltinSkillStore } from "@canvas/stores/use-builtin-skill-store";
import { selectableModelsByCapability, useConfigStore, useEffectiveConfig } from "@canvas/stores/use-config-store";
import { useScriptStore } from "@canvas/stores/use-script-store";
import { useSkillSlotStore } from "@canvas/stores/use-skill-slot-store";
import { ScriptEpisodeWorkspace } from "./script-episode-workspace";

type Phase = "setup" | "outlining" | "outline_ready" | "writing_eps" | "naming";
type PreviewMode = "preview" | "source";

export default function ScriptOriginalCreatePage() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const { message } = App.useApp();
    const config = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const create = useScriptStore((state) => state.create);
    const update = useScriptStore((state) => state.update);
    const loadSkills = useBuiltinSkillStore((state) => state.load);
    const skillsAll = useBuiltinSkillStore((state) => state.skills);
    const skillBindings = useSkillSlotStore((state) => state.bindings);

    const [bootstrap, setBootstrap] = useState<OriginalBootstrap | null>(null);
    const [ready, setReady] = useState(false);
    const [model, setModel] = useState("");
    const [phase, setPhase] = useState<Phase>("setup");
    const [status, setStatus] = useState("");
    const [progressLabel, setProgressLabel] = useState("");
    const [liveStreamText, setLiveStreamText] = useState("");
    const [outline, setOutline] = useState("");
    const [content, setContent] = useState("");
    const [previewMode, setPreviewMode] = useState<PreviewMode>("preview");
    const [record, setRecord] = useState<ScriptRecord | null>(null);
    const abortRef = useRef<AbortController | null>(null);

    const textModels = useMemo(() => selectableModelsByCapability(config, "text"), [config]);
    const outlineSkills = useMemo(
        () => resolveBoundSkills("original.outline", skillBindings, skillsAll),
        [skillBindings, skillsAll],
    );
    const episodeSkills = useMemo(
        () => resolveBoundSkills("original.episodes", skillBindings, skillsAll),
        [skillBindings, skillsAll],
    );

    useEffect(() => {
        const payload = peekOriginalBootstrap();
        if (!payload) {
            navigate("/scripts/original", { replace: true });
            return;
        }
        setBootstrap(payload);
        setReady(true);
        void loadSkills();
        setModel((current) => current || payload.workspace.preferredModel || config.textModel || textModels[0] || "");
    }, [config.textModel, loadSkills, navigate, textModels]);

    useEffect(() => {
        return () => {
            abortRef.current?.abort();
        };
    }, []);

    const ensureModel = () => {
        if (!model || !isAiConfigReady(config, model)) {
            openConfigDialog(true, "channels");
            message.warning(t("scriptsLibrary.aiNeedConfig"));
            return false;
        }
        return true;
    };

    const runOutline = async (previousOutline?: string, instruction?: string) => {
        if (!bootstrap || !ensureModel()) return;
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        setPhase("outlining");
        setStatus(t("scriptsLibrary.wizard.creatingOutline"));
        setProgressLabel("");
        setLiveStreamText("");
        setOutline("");
        setPreviewMode("preview");
        try {
            const nextOutline = await generateScriptOutline({
                config,
                model,
                skills: outlineSkills,
                workspace: bootstrap.workspace,
                previousOutline,
                instruction,
                signal: controller.signal,
                onDelta: (delta) => {
                    setOutline(delta);
                    setLiveStreamText(delta);
                },
            });
            setOutline(nextOutline.trim());
            setLiveStreamText("");
            setPhase("outline_ready");
            setStatus(t("scriptsLibrary.wizard.outlineReady"));
            message.success(t("scriptsLibrary.wizard.outlineReady"));
        } catch (error) {
            if ((error as { name?: string })?.name === "AbortError") return;
            setLiveStreamText("");
            setPhase(previousOutline ? "outline_ready" : "setup");
            setStatus("");
            message.error(error instanceof Error ? error.message : t("scriptsLibrary.aiFailed"));
        }
    };

    const persistWorkspace = async (partial: {
        outlineText: string;
        body?: string;
        title?: string;
        logline?: string;
        mood?: string;
    }) => {
        if (!bootstrap) throw new Error("missing bootstrap");
        const workspace = {
            ...bootstrap.workspace,
            preferredModel: model,
            skillNames: [...new Set([...outlineSkills, ...episodeSkills].map((skill) => skill.name))],
            outline: partial.outlineText,
            logline: partial.logline ?? record?.workspace?.logline,
            mood: partial.mood ?? record?.workspace?.mood,
        };
        const title =
            partial.title ||
            record?.title ||
            titleFromOutline(partial.outlineText) ||
            t("scriptsLibrary.untitled");

        if (record) {
            const next = await update(record.id, {
                title,
                content: partial.body ?? record.content,
                workspace,
            });
            setRecord(next);
            return next;
        }

        const created = await create({
            title,
            source: "original",
            content: partial.body || "",
            workspace,
        });
        setRecord(created);
        return created;
    };

    const runEpisodes = async () => {
        if (!bootstrap || !ensureModel()) return;
        const outlineText = outline.trim();
        if (!outlineText) {
            message.error(t("scriptsLibrary.wizard.outlineRequired"));
            return;
        }

        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;

        try {
            let current = await persistWorkspace({ outlineText, body: content });
            clearOriginalBootstrap();

            const total = bootstrap.workspace.episodes || 24;
            let body = current.content || "";
            setPhase("writing_eps");
            setPreviewMode("preview");

            while (highestEpisodeNumber(body) < total) {
                if (controller.signal.aborted) return;
                const from = highestEpisodeNumber(body) + 1;
                const to = Math.min(total, from + EPISODE_BATCH_SIZE - 1);
                setProgressLabel(`write:${from}-${to}`);
                setLiveStreamText("");
                setStatus(t("scriptsLibrary.wizard.writingEpisodes", { from, to, total }));
                const batch = await generateScriptEpisodeBatch({
                    config,
                    model,
                    skills: episodeSkills,
                    workspace: bootstrap.workspace,
                    outline: outlineText,
                    from,
                    to,
                    existingContent: body,
                    signal: controller.signal,
                    onDelta: (delta) => setLiveStreamText(delta),
                });
                body = body.trim() ? `${body.trimEnd()}\n\n${batch.trim()}` : batch.trim();
                setContent(body);
                setLiveStreamText("");
                setProgressLabel("");
                current = await update(current.id, { content: body, workspace: { ...current.workspace, outline: outlineText } });
                setRecord(current);
            }

            setPhase("naming");
            setProgressLabel("");
            setLiveStreamText("");
            setStatus(t("scriptsLibrary.wizard.creatingTitle"));
            const meta = await generateScriptMeta({
                config,
                model,
                content: `${outlineText}\n\n${body}`,
                workspace: current.workspace,
            });
            const titled = await update(current.id, {
                title: meta.title || current.title,
                content: body,
                workspace: {
                    ...current.workspace,
                    outline: outlineText,
                    logline: meta.logline,
                    mood: meta.mood,
                    preferredModel: model,
                    skillNames: [...new Set([...outlineSkills, ...episodeSkills].map((skill) => skill.name))],
                },
            });
            setRecord(titled);
            message.success(t("scriptsLibrary.wizard.created", { name: titled.title }));
            navigate(`/scripts/${titled.id}`, { replace: true });
        } catch (error) {
            if ((error as { name?: string })?.name === "AbortError") return;
            setProgressLabel("");
            setLiveStreamText("");
            setPhase("outline_ready");
            setStatus(t("scriptsLibrary.wizard.outlineReady"));
            message.error(error instanceof Error ? error.message : t("scriptsLibrary.aiFailed"));
        }
    };

    if (!ready || !bootstrap) {
        return (
            <div className="flex h-full items-center justify-center">
                <Spin />
            </div>
        );
    }

    const tags = [
        bootstrap.draft.plot,
        bootstrap.draft.theme,
        bootstrap.draft.era,
        bootstrap.draft.audience,
        bootstrap.draft.identity,
        `${bootstrap.draft.episodeLength} · ${bootstrap.workspace.episodes}`,
    ];
    const busy = phase === "outlining" || phase === "writing_eps" || phase === "naming";
    const showDoc = phase !== "setup";
    const plannedTotal = bootstrap.workspace.episodes || 24;

    return (
        <div className="flex h-full flex-col overflow-hidden bg-background text-stone-800 dark:text-stone-100">
            <header className="flex shrink-0 items-center gap-3 border-b border-stone-200 px-4 py-3 dark:border-stone-800">
                <Button
                    type="text"
                    icon={<ArrowLeft className="size-4" />}
                    disabled={busy}
                    onClick={() => navigate(record ? `/scripts/${record.id}` : "/scripts/original")}
                >
                    {record ? t("scriptsLibrary.back") : t("scriptsLibrary.wizard.backToWizard")}
                </Button>
                <div className="min-w-0 flex-1">
                    <div className="font-semibold">{t("scriptsLibrary.wizard.createTitle")}</div>
                    <div className="mt-0.5 text-xs text-stone-500">
                        {status || t("scriptsLibrary.wizard.createSubtitle")}
                    </div>
                </div>
                {showDoc ? (
                    <Segmented
                        size="small"
                        value={previewMode}
                        onChange={(value) => setPreviewMode(value as PreviewMode)}
                        options={[
                            { label: t("scriptsLibrary.wizard.preview"), value: "preview" },
                            { label: t("scriptsLibrary.wizard.source"), value: "source" },
                        ]}
                    />
                ) : null}
                {busy ? (
                    <Button
                        danger
                        onClick={() => {
                            abortRef.current?.abort();
                            setProgressLabel("");
                            setLiveStreamText("");
                            setPhase(outline.trim() ? "outline_ready" : "setup");
                            setStatus(outline.trim() ? t("scriptsLibrary.wizard.outlineReady") : "");
                        }}
                    >
                        {t("scriptsLibrary.wizard.stop")}
                    </Button>
                ) : null}
            </header>

            <main className="flex min-h-0 flex-1 flex-col overflow-hidden px-4 py-4 sm:px-6">
                <div className="mx-auto flex h-full min-h-0 w-full max-w-6xl flex-col gap-4">
                    <div className="flex shrink-0 flex-wrap gap-1.5">
                        {tags.map((tag) => (
                            <span
                                key={tag}
                                className="rounded-md bg-stone-100 px-2 py-0.5 text-xs text-stone-700 dark:bg-stone-800 dark:text-stone-200"
                            >
                                {tag}
                            </span>
                        ))}
                    </div>

                    {phase === "setup" ? (
                        <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 overflow-y-auto">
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
                            <div className="rounded-xl border border-stone-200 px-3 py-2.5 text-xs text-stone-500 dark:border-stone-700">
                                <div className="font-medium text-stone-700 dark:text-stone-200">{t("scriptsLibrary.wizard.boundSkills")}</div>
                                <p className="mt-1 leading-relaxed">
                                    {t("scriptsLibrary.wizard.boundSkillsHint", {
                                        outline: outlineSkills[0]?.name || t("scriptsLibrary.wizard.skillUnbound"),
                                        episodes: episodeSkills[0]?.name || t("scriptsLibrary.wizard.skillUnbound"),
                                    })}
                                </p>
                                <Button
                                    type="link"
                                    size="small"
                                    className="!px-0"
                                    onClick={() => openConfigDialog(false, "skill-bindings")}
                                >
                                    {t("scriptsLibrary.wizard.openSkillBindings")}
                                </Button>
                            </div>
                            <Button type="primary" size="large" icon={<Sparkles className="size-4" />} onClick={() => void runOutline()}>
                                {t("scriptsLibrary.wizard.startOutline")}
                            </Button>
                        </div>
                    ) : null}

                    {showDoc ? (
                        <div className="min-h-0 flex-1">
                            <ScriptEpisodeWorkspace
                                content={content}
                                outline={outline}
                                plannedTotal={plannedTotal}
                                progressLabel={progressLabel}
                                progressText={status}
                                liveStreamText={liveStreamText}
                                busy={busy}
                                previewMode={previewMode}
                                preferOutline={phase === "outlining" || phase === "outline_ready"}
                                onOutlineChange={(value) => setOutline(value)}
                                onEpisodeChange={(number, text) => setContent(replaceEpisodeText(content, number, text))}
                                onWriteEpisodes={phase === "outline_ready" ? () => void runEpisodes() : undefined}
                                onRegenerateOutline={
                                    phase === "outline_ready"
                                        ? () => void runOutline(outline, t("scriptsLibrary.wizard.regenerateOutlineHint"))
                                        : undefined
                                }
                                onStop={
                                    busy
                                        ? () => {
                                              abortRef.current?.abort();
                                              setProgressLabel("");
                                              setLiveStreamText("");
                                              setPhase(outline.trim() ? "outline_ready" : "setup");
                                              setStatus(outline.trim() ? t("scriptsLibrary.wizard.outlineReady") : "");
                                          }
                                        : undefined
                                }
                            />
                        </div>
                    ) : null}
                </div>
            </main>
        </div>
    );
}
