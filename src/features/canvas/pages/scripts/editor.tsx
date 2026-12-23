import { useEffect, useMemo, useRef, useState } from "react";
import { App, Button, Input, Segmented, Spin } from "antd";
import { ArrowLeft, Check, Film, LoaderCircle, Sparkles } from "lucide-react";
import { useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { highestEpisodeNumber } from "@canvas/lib/scripts/episode-parse";
import { replaceEpisodeText } from "@canvas/lib/scripts/episode-slots";
import { ensureAdaptExcerpt } from "@canvas/lib/scripts/ensure-adapt-excerpt";
import { generateAdaptEpisodeBatch, generateAdaptOutline, hasAdaptOutline, isAdaptScript } from "@canvas/lib/scripts/generate-script";
import { EPISODE_BATCH_SIZE } from "@canvas/lib/scripts/prompts";
import type { ScriptRecord } from "@canvas/lib/scripts/types";
import { resolveAdaptEpisodeSkills, resolveAdaptOutlineSkills } from "@canvas/lib/skill-slots/resolve";
import { useBuiltinSkillStore } from "@canvas/stores/use-builtin-skill-store";
import { useConfigStore, useEffectiveConfig } from "@canvas/stores/use-config-store";
import { useScriptStore } from "@canvas/stores/use-script-store";
import { useSkillSlotStore } from "@canvas/stores/use-skill-slot-store";
import { ScriptAiProduceModal } from "./script-ai-produce-modal";
import { ScriptEpisodeWorkspace } from "./script-episode-workspace";

const AUTOSAVE_MS = 600;

export default function ScriptEditorPage() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const { id = "" } = useParams<{ id: string }>();
    const { message } = App.useApp();
    const get = useScriptStore((state) => state.get);
    const update = useScriptStore((state) => state.update);
    const config = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const loadSkills = useBuiltinSkillStore((state) => state.load);
    const skillsAll = useBuiltinSkillStore((state) => state.skills);
    const skillBindings = useSkillSlotStore((state) => state.bindings);

    const [record, setRecord] = useState<ScriptRecord | null>(null);
    const [title, setTitle] = useState("");
    const [content, setContent] = useState("");
    const [outline, setOutline] = useState("");
    const [previewMode, setPreviewMode] = useState<"preview" | "source">("preview");
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [dirty, setDirty] = useState(false);
    const [savedAt, setSavedAt] = useState<string | null>(null);
    const [missing, setMissing] = useState(false);
    const [aiOpen, setAiOpen] = useState(false);
    const [adaptBusy, setAdaptBusy] = useState(false);
    const [progressLabel, setProgressLabel] = useState("");
    const [liveStreamText, setLiveStreamText] = useState("");
    const [progressText, setProgressText] = useState("");
    const abortRef = useRef<AbortController | null>(null);
    const titleRef = useRef(title);
    const contentRef = useRef(content);
    const outlineRef = useRef(outline);

    titleRef.current = title;
    contentRef.current = content;
    outlineRef.current = outline;

    const adapting = Boolean(record && isAdaptScript(record));
    const outlineSkills = useMemo(
        () => resolveAdaptOutlineSkills(skillBindings, skillsAll),
        [skillBindings, skillsAll],
    );
    const episodeSkills = useMemo(
        () => resolveAdaptEpisodeSkills(skillBindings, skillsAll),
        [skillBindings, skillsAll],
    );

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        setMissing(false);
        void loadSkills();
        void (async () => {
            try {
                const next = await get(id);
                if (cancelled) return;
                if (!next) {
                    setMissing(true);
                    setLoading(false);
                    return;
                }
                setRecord(next);
                setTitle(next.title);
                setContent(next.content);
                setOutline(next.workspace?.outline || "");
                setSavedAt(next.updatedAt);
                setDirty(false);
                setLoading(false);
            } catch (error) {
                if (cancelled) return;
                message.error(error instanceof Error ? error.message : t("scriptsLibrary.loadFailed"));
                setMissing(true);
                setLoading(false);
            }
        })();
        return () => {
            cancelled = true;
            abortRef.current?.abort();
        };
    }, [get, id, loadSkills, message, t]);

    useEffect(() => {
        if (loading || missing || !dirty || adaptBusy) return;
        const timer = window.setTimeout(() => {
            void (async () => {
                setSaving(true);
                try {
                    const next = await update(id, {
                        title: titleRef.current,
                        content: contentRef.current,
                        workspace: {
                            ...record?.workspace,
                            outline: outlineRef.current || undefined,
                        },
                    });
                    setRecord(next);
                    setDirty(false);
                    setSavedAt(next.updatedAt);
                } catch (error) {
                    message.error(error instanceof Error ? error.message : t("scriptsLibrary.saveFailed"));
                } finally {
                    setSaving(false);
                }
            })();
        }, AUTOSAVE_MS);
        return () => window.clearTimeout(timer);
    }, [adaptBusy, content, dirty, id, loading, missing, message, outline, record?.workspace, t, title, update]);

    const status = useMemo(() => {
        if (saving) return t("scriptsLibrary.saving");
        if (dirty) return t("scriptsLibrary.unsaved");
        if (savedAt) return t("scriptsLibrary.saved");
        return "";
    }, [dirty, savedAt, saving, t]);

    const ensureModel = () => {
        const model = record?.workspace?.preferredModel || config.textModel || "";
        if (!model || !isAiConfigReady(config, model)) {
            openConfigDialog(true, "channels");
            message.warning(t("scriptsLibrary.aiNeedConfig"));
            return "";
        }
        return model;
    };

    const runAdaptOutline = async () => {
        if (!record) return;
        const model = ensureModel();
        if (!model) return;
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        setAdaptBusy(true);
        setProgressText(t("scriptsLibrary.adaptOutlining"));
        setLiveStreamText("");
        try {
            const excerpt = await ensureAdaptExcerpt(record.workspace);
            const nextOutline = await generateAdaptOutline({
                config,
                model,
                skills: outlineSkills,
                workspace: { ...record.workspace, outline },
                title: record.workspace?.referenceBookTitle || title,
                excerpt,
                previousOutline: outline.trim() || undefined,
                signal: controller.signal,
                onDelta: (delta) => {
                    setOutline(delta);
                    setLiveStreamText(delta);
                },
            });
            const saved = await update(id, {
                title: titleRef.current,
                content: contentRef.current,
                workspace: {
                    ...record.workspace,
                    writingMode: "adapt",
                    outline: nextOutline.trim(),
                    referenceExcerpt: excerpt,
                    preferredModel: model,
                    skillNames: outlineSkills.map((skill) => skill.name),
                },
            });
            setRecord(saved);
            setOutline(saved.workspace?.outline || nextOutline.trim());
            setLiveStreamText("");
            setDirty(false);
            message.success(t("scriptsLibrary.wizard.outlineReady"));
        } catch (error) {
            if ((error as { name?: string })?.name === "AbortError") return;
            message.error(error instanceof Error ? error.message : t("scriptsLibrary.aiFailed"));
        } finally {
            setAdaptBusy(false);
            setProgressText("");
            setLiveStreamText("");
        }
    };

    const runAdaptEpisodes = async () => {
        if (!record) return;
        const model = ensureModel();
        if (!model) return;
        const outlineText = outline.trim();
        if (!hasAdaptOutline(outlineText)) {
            message.error(t("scriptsLibrary.wizard.outlineRequired"));
            return;
        }
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        setAdaptBusy(true);
        try {
            const excerpt = await ensureAdaptExcerpt(record.workspace);
            const total = record.workspace?.episodes || 60;
            let body = contentRef.current;
            while (highestEpisodeNumber(body) < total) {
                if (controller.signal.aborted) return;
                const from = highestEpisodeNumber(body) + 1;
                const to = Math.min(total, from + EPISODE_BATCH_SIZE - 1);
                setProgressLabel(`write:${from}-${to}`);
                setProgressText(t("scriptsLibrary.wizard.writingEpisodes", { from, to, total }));
                setLiveStreamText("");
                const batch = await generateAdaptEpisodeBatch({
                    config,
                    model,
                    skills: episodeSkills,
                    workspace: { ...record.workspace, outline: outlineText },
                    outline: outlineText,
                    excerpt,
                    from,
                    to,
                    existingContent: body,
                    signal: controller.signal,
                    onDelta: (delta) => setLiveStreamText(delta),
                });
                body = body.trim() ? `${body.trimEnd()}\n\n${batch.trim()}` : batch.trim();
                setContent(body);
                const saved = await update(id, {
                    content: body,
                    workspace: {
                        ...record.workspace,
                        writingMode: "adapt",
                        outline: outlineText,
                        referenceExcerpt: excerpt,
                        preferredModel: model,
                        skillNames: [...new Set([...outlineSkills, ...episodeSkills].map((skill) => skill.name))],
                    },
                });
                setRecord(saved);
            }
            message.success(t("scriptsLibrary.aiDone"));
        } catch (error) {
            if ((error as { name?: string })?.name === "AbortError") return;
            message.error(error instanceof Error ? error.message : t("scriptsLibrary.aiFailed"));
        } finally {
            setAdaptBusy(false);
            setProgressLabel("");
            setProgressText("");
            setLiveStreamText("");
        }
    };

    if (loading) {
        return (
            <div className="flex h-full items-center justify-center">
                <Spin />
            </div>
        );
    }

    if (missing || !record) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-3 px-4">
                <p className="text-sm text-stone-500">{t("scriptsLibrary.notFound")}</p>
                <Button icon={<ArrowLeft className="size-3.5" />} onClick={() => navigate("/scripts")}>
                    {t("scriptsLibrary.back")}
                </Button>
            </div>
        );
    }

    return (
        <div className="flex h-full flex-col overflow-hidden bg-background text-stone-800 dark:text-stone-100">
            <header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-stone-200 px-4 py-3 dark:border-stone-800">
                <Button type="text" icon={<ArrowLeft className="size-4" />} onClick={() => navigate("/scripts")}>
                    {t("scriptsLibrary.back")}
                </Button>
                <div className="min-w-0 flex-1">
                    <Input
                        variant="borderless"
                        className="!px-0 !text-lg !font-semibold"
                        value={title}
                        placeholder={t("scriptsLibrary.titlePlaceholder")}
                        onChange={(event) => {
                            setDirty(true);
                            setTitle(event.target.value);
                        }}
                    />
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-stone-500">
                        <span>{t(`scriptsLibrary.sources.${record.source}`)}</span>
                        {adapting ? (
                            <>
                                <span>·</span>
                                <span>{t("scriptsLibrary.adaptBadge")}</span>
                            </>
                        ) : null}
                        <span>·</span>
                        <span className="inline-flex items-center gap-1">
                            {saving ? <LoaderCircle className="size-3 animate-spin" /> : <Check className="size-3" />}
                            {status}
                        </span>
                    </div>
                </div>
                <Segmented
                    size="small"
                    value={previewMode}
                    onChange={(value) => setPreviewMode(value as "preview" | "source")}
                    options={[
                        { label: t("scriptsLibrary.wizard.preview"), value: "preview" },
                        { label: t("scriptsLibrary.wizard.source"), value: "source" },
                    ]}
                />
                <Button icon={<Film className="size-3.5" />} onClick={() => navigate(`/production/${id}`)}>
                    {t("scriptsLibrary.openProduction")}
                </Button>
                <Button type="primary" icon={<Sparkles className="size-3.5" />} onClick={() => setAiOpen(true)}>
                    {t("scriptsLibrary.aiTitle")}
                </Button>
            </header>
            <main className="min-h-0 flex-1 px-4 py-4 sm:px-6">
                <ScriptEpisodeWorkspace
                    content={content}
                    outline={outline}
                    outlineReady={hasAdaptOutline(outline)}
                    plannedTotal={record.workspace?.episodes}
                    previewMode={previewMode}
                    preferOutline={adapting && !content.trim()}
                    busy={adaptBusy}
                    progressLabel={progressLabel}
                    progressText={progressText}
                    liveStreamText={liveStreamText}
                    onStop={() => abortRef.current?.abort()}
                    onOutlineChange={(value) => {
                        setDirty(true);
                        setOutline(value);
                    }}
                    onEpisodeChange={(number, text) => {
                        setDirty(true);
                        setContent(replaceEpisodeText(content, number, text));
                    }}
                    onRegenerateOutline={adapting ? () => void runAdaptOutline() : undefined}
                    onWriteEpisodes={adapting && hasAdaptOutline(outline) ? () => void runAdaptEpisodes() : undefined}
                />
            </main>

            <ScriptAiProduceModal
                open={aiOpen}
                script={{
                    title,
                    content,
                    source: record.source,
                    workspace: { ...record.workspace, outline: outline || record.workspace?.outline },
                }}
                onClose={() => setAiOpen(false)}
                onApplied={async (nextContent, meta) => {
                    const next = await update(id, {
                        title: titleRef.current,
                        content: meta.asOutline ? contentRef.current : nextContent,
                        workspace: {
                            ...record.workspace,
                            outline: meta.asOutline ? nextContent : outlineRef.current || record.workspace?.outline,
                            preferredModel: meta.model,
                            skillNames: meta.skillNames,
                        },
                    });
                    setRecord(next);
                    setContent(next.content);
                    setTitle(next.title);
                    setOutline(next.workspace?.outline || "");
                    setDirty(false);
                    setSavedAt(next.updatedAt);
                    setPreviewMode("preview");
                }}
            />
        </div>
    );
}
