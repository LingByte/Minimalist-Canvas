import { useEffect, useMemo, useState } from "react";
import { App, Button, Empty, Input, Modal, Spin, Upload } from "antd";
import { ClipboardPaste, FilePlus2, FileText, Import, PenLine, Search, Sparkles, Trash2 } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { loadLibraryReferenceSample } from "@canvas/lib/creative-harness/library-reference";
import { splitImportedScreenplay } from "@canvas/lib/scripts/import-screenplay";
import type { ScriptRecord } from "@canvas/lib/scripts/types";
import { isTauri } from "@canvas/services/fs-store";
import { listLocalNovels, type LocalNovel } from "@canvas/services/novel-library";
import { useScriptStore } from "@canvas/stores/use-script-store";
import { ScriptAiProduceModal } from "./script-ai-produce-modal";

function formatUpdatedAt(value: string) {
    try {
        return new Date(value).toLocaleString();
    } catch {
        return value;
    }
}

export default function ScriptsPage() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const { message, modal } = App.useApp();
    const scripts = useScriptStore((state) => state.scripts);
    const loading = useScriptStore((state) => state.loading);
    const loaded = useScriptStore((state) => state.loaded);
    const load = useScriptStore((state) => state.load);
    const create = useScriptStore((state) => state.create);
    const update = useScriptStore((state) => state.update);
    const remove = useScriptStore((state) => state.remove);

    const [query, setQuery] = useState("");
    const [pasteOpen, setPasteOpen] = useState(false);
    const [pasteTitle, setPasteTitle] = useState("");
    const [pasteBody, setPasteBody] = useState("");
    const [pasteBusy, setPasteBusy] = useState(false);
    const [novelOpen, setNovelOpen] = useState(false);
    const [novels, setNovels] = useState<LocalNovel[]>([]);
    const [novelsLoading, setNovelsLoading] = useState(false);
    const [importBusy, setImportBusy] = useState(false);

    const [aiScript, setAiScript] = useState<ScriptRecord | null>(null);

    useEffect(() => {
        void load();
    }, [load]);

    const filtered = useMemo(() => {
        const keyword = query.trim().toLowerCase();
        if (!keyword) return scripts;
        return scripts.filter((script) => {
            return [script.title, script.content, script.source, script.workspace?.idea || ""].some((value) =>
                value.toLowerCase().includes(keyword),
            );
        });
    }, [query, scripts]);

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
                return false;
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
        return false;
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

    const importFromNovel = async (book: LocalNovel) => {
        setImportBusy(true);
        try {
            const sample = await loadLibraryReferenceSample(book.path, {
                maxChars: 120_000,
                maxChapters: 40,
                strategy: "range",
                chapterStart: 0,
            });
            const record = await create({
                title: sample.title || book.name,
                source: "fanqie",
                content: sample.text,
                workspace: {
                    referenceBookId: book.path,
                    referenceBookPath: book.path,
                    referenceBookTitle: sample.title || book.name,
                },
            });
            setNovelOpen(false);
            message.success(t("scriptsLibrary.importedFromNovel", { name: record.title }));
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

    return (
        <div className="flex h-full flex-col overflow-hidden bg-background text-stone-800 dark:text-stone-100">
            <main className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:py-8">
                <div className="mx-auto max-w-5xl">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                            <h1 className="text-2xl font-semibold tracking-tight">{t("scriptsLibrary.title")}</h1>
                            <p className="mt-1 text-sm text-stone-500 dark:text-stone-400">{t("scriptsLibrary.subtitle")}</p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <Button type="primary" icon={<PenLine className="size-3.5" />} onClick={() => navigate("/scripts/original")}>
                                {t("scriptsLibrary.newOriginal")}
                            </Button>
                            <Button icon={<FilePlus2 className="size-3.5" />} onClick={() => void onCreateBlank()}>
                                {t("scriptsLibrary.newBlank")}
                            </Button>
                            <Button icon={<ClipboardPaste className="size-3.5" />} onClick={() => setPasteOpen(true)}>
                                {t("scriptsLibrary.pasteImport")}
                            </Button>
                            <Upload accept=".txt,.md,.markdown,text/plain,text/markdown" showUploadList={false} beforeUpload={onFileImport}>
                                <Button icon={<FileText className="size-3.5" />}>{t("scriptsLibrary.fileImport")}</Button>
                            </Upload>
                            <Button icon={<Import className="size-3.5" />} onClick={() => void openNovelPicker()}>
                                {t("scriptsLibrary.fromNovel")}
                            </Button>
                        </div>
                    </div>

                    <div className="mt-5">
                        <Input
                            allowClear
                            prefix={<Search className="size-4 text-stone-400" />}
                            value={query}
                            placeholder={t("scriptsLibrary.search")}
                            onChange={(event) => setQuery(event.target.value)}
                        />
                    </div>

                    {!loaded || loading ? (
                        <div className="flex justify-center py-20">
                            <Spin />
                        </div>
                    ) : filtered.length ? (
                        <div className="mt-5 grid gap-3 sm:grid-cols-2">
                            {filtered.map((script) => (
                                <article
                                    key={script.id}
                                    className="group flex cursor-pointer flex-col rounded-2xl border border-stone-200/80 bg-white/80 p-4 transition hover:border-stone-300 dark:border-stone-700/80 dark:bg-stone-900/50 dark:hover:border-stone-600"
                                    onClick={() => openEditor(script.id)}
                                >
                                    <div className="flex items-start justify-between gap-2">
                                        <div className="min-w-0">
                                            <div className="truncate font-medium">{script.title}</div>
                                            <div className="mt-0.5 text-xs text-stone-500">
                                                {t(`scriptsLibrary.sources.${script.source}`)} · {formatUpdatedAt(script.updatedAt)}
                                            </div>
                                        </div>
                                        <div className="flex shrink-0 items-center gap-0.5">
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
                                    <p className="mt-3 line-clamp-3 text-sm text-stone-600 dark:text-stone-300">
                                        {script.content.trim() || script.workspace?.idea || t("scriptsLibrary.emptyContent")}
                                    </p>
                                </article>
                            ))}
                        </div>
                    ) : (
                        <Empty className="py-20" description={query ? t("scriptsLibrary.noMatch") : t("scriptsLibrary.empty")} />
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
                                onClick={() => void importFromNovel(book)}
                            >
                                <span className="min-w-0 truncate font-medium">{book.name}</span>
                                <span className="shrink-0 text-xs text-stone-500">{book.ext.toUpperCase()}</span>
                            </button>
                        ))}
                    </div>
                ) : (
                    <Empty className="py-10" description={t("scriptsLibrary.novelsEmpty")} />
                )}
            </Modal>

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
