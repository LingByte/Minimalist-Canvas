import { useEffect, useMemo, useRef, useState } from "react";
import { App, Button, Dropdown, Input, Modal, Spin, Tag } from "antd";
import { ClipboardPaste, FilePlus2, FileText, Import, MoreHorizontal, PenLine, Search, Sparkles, Trash2 } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { EmptyState } from "@canvas/components/ui/empty-state";
import { splitEpisodes } from "@canvas/lib/scripts/episode-parse";
import { loadNovelAdaptSource, workspaceFromNovelAdapt, type NovelAdaptParams } from "@canvas/lib/scripts/import-novel-script";
import { splitImportedScreenplay } from "@canvas/lib/scripts/import-screenplay";
import { SCRIPT_SOURCES, type ScriptRecord, type ScriptSource } from "@canvas/lib/scripts/types";
import { cn } from "@canvas/lib/utils";
import { isTauri } from "@canvas/services/fs-store";
import { listLocalNovels, type LocalNovel } from "@canvas/services/novel-library";
import { useScriptStore } from "@canvas/stores/use-script-store";
import { NovelAdaptSetupModal } from "./novel-adapt-setup-modal";
import { ScriptAiProduceModal } from "./script-ai-produce-modal";

function formatUpdatedAt(value: string) {
    try {
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return value;
        return date.toLocaleString(undefined, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
    } catch {
        return value;
    }
}

function scriptPreview(script: ScriptRecord, empty: string) {
    const text = (script.content.trim() || script.workspace?.idea || "").replace(/\s+/g, " ");
    return text || empty;
}

function scriptEpisodeCount(script: ScriptRecord) {
    const written = splitEpisodes(script.content).length;
    if (written) return written;
    return script.workspace?.episodes || 0;
}

export default function ScriptsPage() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const { message, modal } = App.useApp();
    const fileRef = useRef<HTMLInputElement>(null);
    const scripts = useScriptStore((state) => state.scripts);
    const loading = useScriptStore((state) => state.loading);
    const loaded = useScriptStore((state) => state.loaded);
    const load = useScriptStore((state) => state.load);
    const create = useScriptStore((state) => state.create);
    const update = useScriptStore((state) => state.update);
    const remove = useScriptStore((state) => state.remove);

    const [query, setQuery] = useState("");
    const [sourceFilter, setSourceFilter] = useState<ScriptSource | "all">("all");
    const [pasteOpen, setPasteOpen] = useState(false);
    const [pasteTitle, setPasteTitle] = useState("");
    const [pasteBody, setPasteBody] = useState("");
    const [pasteBusy, setPasteBusy] = useState(false);
    const [novelOpen, setNovelOpen] = useState(false);
    const [novels, setNovels] = useState<LocalNovel[]>([]);
    const [novelsLoading, setNovelsLoading] = useState(false);
    const [importBusy, setImportBusy] = useState(false);
    const [pendingNovel, setPendingNovel] = useState<LocalNovel | null>(null);

    const [aiScript, setAiScript] = useState<ScriptRecord | null>(null);

    useEffect(() => {
        void load();
    }, [load]);

    const filtered = useMemo(() => {
        const keyword = query.trim().toLowerCase();
        return scripts.filter((script) => {
            if (sourceFilter !== "all" && script.source !== sourceFilter) return false;
            if (!keyword) return true;
            return [script.title, script.content, script.source, script.workspace?.idea || ""].some((value) =>
                value.toLowerCase().includes(keyword),
            );
        });
    }, [query, scripts, sourceFilter]);

    const libraryEmpty = !scripts.length;
    const filterEmpty = !libraryEmpty && !filtered.length;

    const openEditor = (id: string) => navigate(`/scripts/${id}`);

    const onCreateBlank = async () => {
        try {
            const record = await create({ title: t("scriptsLibrary.untitled"), source: "blank", content: "" });
            openEditor(record.id);
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("scriptsLibrary.createFailed"));
        }
    };

    const onPasteImport = async () => {
        const raw = pasteBody.trim();
        if (!raw) {
            message.error(t("scriptsLibrary.pasteRequired"));
            return;
        }
        setPasteBusy(true);
        try {
            const { content, episodes } = splitImportedScreenplay(raw);
            const record = await create({
                title: pasteTitle.trim() || t("scriptsLibrary.untitled"),
                source: "manual",
                content,
                workspace: { episodes: Math.max(episodes.length, 1) },
            });
            setPasteOpen(false);
            setPasteTitle("");
            setPasteBody("");
            message.success(t("scriptsLibrary.importedEpisodes", { count: episodes.length }));
            openEditor(record.id);
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("scriptsLibrary.createFailed"));
        } finally {
            setPasteBusy(false);
        }
    };

    const onFileImport = async (file: File) => {
        try {
            const text = await file.text();
            if (!text.trim()) {
                message.error(t("scriptsLibrary.fileEmpty"));
                return;
            }
            const { content, episodes } = splitImportedScreenplay(text);
            const title = file.name.replace(/\.[^.]+$/, "") || t("scriptsLibrary.untitled");
            const record = await create({
                title,
                source: "file",
                content,
                workspace: { episodes: Math.max(episodes.length, 1) },
            });
            message.success(t("scriptsLibrary.importedEpisodes", { count: episodes.length }));
            openEditor(record.id);
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("scriptsLibrary.createFailed"));
        }
    };

    const openNovelPicker = async () => {
        if (!isTauri()) {
            message.info(t("scriptsLibrary.novelsDesktopOnly"));
            return;
        }
        setNovelOpen(true);
        setNovelsLoading(true);
        try {
            setNovels(await listLocalNovels());
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("scriptsLibrary.novelsLoadFailed"));
            setNovelOpen(false);
        } finally {
            setNovelsLoading(false);
        }
    };

    const importFromNovel = async (book: LocalNovel, params: NovelAdaptParams) => {
        setImportBusy(true);
        try {
            const draft = await loadNovelAdaptSource(book.path);
            const workspace = workspaceFromNovelAdapt(draft, book.path, params);
            const record = await create({
                title: draft.title || book.name,
                source: "fanqie",
                content: "",
                workspace,
            });
            setPendingNovel(null);
            setNovelOpen(false);
            message.success(t("scriptsLibrary.importedFromNovel", { name: record.title, count: workspace.episodes || 0 }));
            openEditor(record.id);
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("scriptsLibrary.importFailed"));
        } finally {
            setImportBusy(false);
        }
    };

    const onDelete = (id: string, title: string) => {
        modal.confirm({
            title: t("scriptsLibrary.deleteTitle", { name: title }),
            content: t("scriptsLibrary.deleteDescription"),
            okText: t("scriptsLibrary.delete"),
            okButtonProps: { danger: true },
            onOk: async () => {
                try {
                    await remove(id);
                    message.success(t("scriptsLibrary.deleted", { name: title }));
                } catch (error) {
                    message.error(error instanceof Error ? error.message : t("scriptsLibrary.deleteFailed"));
                    throw error;
                }
            },
        });
    };

    const clearFilters = () => {
        setQuery("");
        setSourceFilter("all");
    };

    return (
        <div className="flex h-full flex-col overflow-hidden bg-background text-stone-800 dark:text-stone-100">
            <main className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">
                <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                            <div className="flex flex-wrap items-baseline gap-2">
                                <h1 className="text-xl font-semibold tracking-tight text-stone-950 dark:text-stone-100">{t("scriptsLibrary.title")}</h1>
                                <span className="text-sm text-stone-500 dark:text-stone-400">{t("scriptsLibrary.count", { count: scripts.length })}</span>
                            </div>
                            <p className="mt-1 text-sm text-stone-500 dark:text-stone-400">{t("scriptsLibrary.subtitle")}</p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <Dropdown
                                trigger={["click"]}
                                menu={{
                                    items: [
                                        {
                                            key: "paste",
                                            icon: <ClipboardPaste className="size-3.5" />,
                                            label: t("scriptsLibrary.pasteImport"),
                                            onClick: () => setPasteOpen(true),
                                        },
                                        {
                                            key: "file",
                                            icon: <FileText className="size-3.5" />,
                                            label: t("scriptsLibrary.fileImport"),
                                            onClick: () => fileRef.current?.click(),
                                        },
                                        {
                                            key: "novel",
                                            icon: <Import className="size-3.5" />,
                                            label: t("scriptsLibrary.fromNovel"),
                                            onClick: () => void openNovelPicker(),
                                        },
                                    ],
                                }}
                            >
                                <Button icon={<MoreHorizontal className="size-3.5" />}>{t("scriptsLibrary.importMenu")}</Button>
                            </Dropdown>
                            <Button icon={<FilePlus2 className="size-3.5" />} onClick={() => void onCreateBlank()}>
                                {t("scriptsLibrary.newBlank")}
                            </Button>
                            <Button type="primary" icon={<PenLine className="size-3.5" />} onClick={() => navigate("/scripts/original")}>
                                {t("scriptsLibrary.newOriginal")}
                            </Button>
                        </div>
                    </div>

                    <input
                        ref={fileRef}
                        type="file"
                        accept=".txt,.md,.markdown,text/plain,text/markdown"
                        className="hidden"
                        onChange={(event) => {
                            const file = event.target.files?.[0];
                            event.target.value = "";
                            if (file) void onFileImport(file);
                        }}
                    />

                    {!libraryEmpty ? (
                        <div className="flex flex-col gap-3 rounded-2xl border border-stone-200/80 bg-white/70 p-3 dark:border-stone-700/80 dark:bg-stone-900/40">
                            <Input
                                allowClear
                                prefix={<Search className="size-4 text-stone-400" />}
                                value={query}
                                placeholder={t("scriptsLibrary.search")}
                                onChange={(event) => setQuery(event.target.value)}
                            />
                            <div className="flex flex-wrap items-center gap-2">
                                <Tag.CheckableTag
                                    checked={sourceFilter === "all"}
                                    className={cn("prompt-filter-tag", sourceFilter === "all" && "is-active")}
                                    onChange={() => setSourceFilter("all")}
                                >
                                    {t("common.all")}
                                </Tag.CheckableTag>
                                {SCRIPT_SOURCES.map((source) => (
                                    <Tag.CheckableTag
                                        key={source}
                                        checked={sourceFilter === source}
                                        className={cn("prompt-filter-tag", sourceFilter === source && "is-active")}
                                        onChange={() => setSourceFilter(source)}
                                    >
                                        {t(`scriptsLibrary.sources.${source}`)}
                                    </Tag.CheckableTag>
                                ))}
                            </div>
                        </div>
                    ) : null}

                    {!loaded || loading ? (
                        <div className="flex justify-center py-20">
                            <Spin />
                        </div>
                    ) : filtered.length ? (
                        <ul className="divide-y divide-stone-200/80 overflow-hidden rounded-2xl border border-stone-200/80 bg-white/80 dark:divide-stone-700/80 dark:border-stone-700/80 dark:bg-stone-900/50">
                            {filtered.map((script) => {
                                const episodes = scriptEpisodeCount(script);
                                return (
                                    <li key={script.id}>
                                        <div
                                            className="group flex cursor-pointer items-start gap-3 px-4 py-3 transition hover:bg-stone-50 dark:hover:bg-stone-800/50"
                                            onClick={() => openEditor(script.id)}
                                        >
                                            <div className="min-w-0 flex-1">
                                                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                                                    <div className="truncate font-medium">{script.title}</div>
                                                    <span className="text-xs text-stone-500">
                                                        {t(`scriptsLibrary.sources.${script.source}`)}
                                                        {episodes ? ` · ${t("scriptsLibrary.episodeCount", { count: episodes })}` : ""}
                                                        {` · ${formatUpdatedAt(script.updatedAt)}`}
                                                    </span>
                                                </div>
                                                <p className="mt-1 truncate text-sm text-stone-500 dark:text-stone-400">
                                                    {scriptPreview(script, t("scriptsLibrary.emptyContent"))}
                                                </p>
                                            </div>
                                            <div className="flex shrink-0 items-center gap-0.5 pt-0.5">
                                                <Button
                                                    size="small"
                                                    type="text"
                                                    icon={<Sparkles className="size-3.5" />}
                                                    aria-label={t("scriptsLibrary.aiTitle")}
                                                    onClick={(event) => {
                                                        event.stopPropagation();
                                                        setAiScript(script);
                                                    }}
                                                />
                                                <Button
                                                    size="small"
                                                    danger
                                                    type="text"
                                                    icon={<Trash2 className="size-3.5" />}
                                                    aria-label={t("scriptsLibrary.delete")}
                                                    onClick={(event) => {
                                                        event.stopPropagation();
                                                        onDelete(script.id, script.title);
                                                    }}
                                                />
                                            </div>
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                    ) : (
                        <EmptyState
                            className="rounded-2xl border border-dashed border-stone-200/80 py-16 dark:border-stone-700/80"
                            description={libraryEmpty ? t("scriptsLibrary.empty") : t("scriptsLibrary.noMatch")}
                            action={
                                libraryEmpty ? (
                                    <>
                                        <Button type="primary" onClick={() => navigate("/scripts/original")}>
                                            {t("scriptsLibrary.newOriginal")}
                                        </Button>
                                        <Button onClick={() => void onCreateBlank()}>{t("scriptsLibrary.newBlank")}</Button>
                                    </>
                                ) : filterEmpty ? (
                                    <Button onClick={clearFilters}>{t("scriptsLibrary.clearFilters")}</Button>
                                ) : null
                            }
                        />
                    )}
                </div>
            </main>

            <Modal
                title={t("scriptsLibrary.pasteTitle")}
                open={pasteOpen}
                onCancel={() => setPasteOpen(false)}
                onOk={() => void onPasteImport()}
                confirmLoading={pasteBusy}
                okText={t("scriptsLibrary.create")}
                destroyOnHidden
            >
                <div className="space-y-3 pt-1">
                    <Input
                        value={pasteTitle}
                        placeholder={t("scriptsLibrary.titlePlaceholder")}
                        onChange={(event) => setPasteTitle(event.target.value)}
                    />
                    <Input.TextArea
                        rows={10}
                        value={pasteBody}
                        placeholder={t("scriptsLibrary.pastePlaceholder")}
                        onChange={(event) => setPasteBody(event.target.value)}
                    />
                    <p className="text-xs text-stone-500">{t("scriptsLibrary.pasteSplitHint")}</p>
                </div>
            </Modal>

            <Modal
                title={t("scriptsLibrary.fromNovelTitle")}
                open={novelOpen}
                onCancel={() => !importBusy && setNovelOpen(false)}
                footer={null}
                destroyOnHidden
                width={640}
            >
                {novelsLoading ? (
                    <div className="flex justify-center py-12">
                        <Spin />
                    </div>
                ) : novels.length ? (
                    <div className="max-h-[50vh] space-y-2 overflow-y-auto py-1">
                        {novels.map((book) => (
                            <button
                                key={book.path}
                                type="button"
                                disabled={importBusy}
                                className="flex w-full items-center justify-between gap-3 rounded-xl border border-stone-200 px-3 py-2 text-left transition hover:bg-stone-50 disabled:opacity-60 dark:border-stone-700 dark:hover:bg-stone-800/60"
                                onClick={() => setPendingNovel(book)}
                            >
                                <span className="min-w-0 truncate font-medium">{book.name}</span>
                                <span className="shrink-0 text-xs text-stone-500">{book.ext.toUpperCase()}</span>
                            </button>
                        ))}
                    </div>
                ) : (
                    <EmptyState compact className="py-10" description={t("scriptsLibrary.novelsEmpty")} />
                )}
            </Modal>

            <NovelAdaptSetupModal
                open={Boolean(pendingNovel)}
                bookName={pendingNovel?.name || ""}
                busy={importBusy}
                onCancel={() => !importBusy && setPendingNovel(null)}
                onConfirm={(params) => {
                    if (pendingNovel) void importFromNovel(pendingNovel, params);
                }}
            />

            {aiScript ? (
                <ScriptAiProduceModal
                    open
                    script={aiScript}
                    onClose={() => {
                        const id = aiScript.id;
                        setAiScript(null);
                        openEditor(id);
                    }}
                    onApplied={async (content, meta) => {
                        const next = await update(aiScript.id, {
                            content: meta.asOutline ? aiScript.content : content,
                            workspace: {
                                ...aiScript.workspace,
                                outline: meta.asOutline ? content : aiScript.workspace?.outline,
                                preferredModel: meta.model,
                                skillNames: meta.skillNames,
                            },
                        });
                        setAiScript(next);
                        openEditor(next.id);
                    }}
                />
            ) : null}
        </div>
    );
}
