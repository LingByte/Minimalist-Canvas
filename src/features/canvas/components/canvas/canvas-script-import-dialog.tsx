import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { App, Button, Checkbox, Input, Modal, Popover, Select, Spin } from "antd";
import { CircleHelp, FileUp, ScrollText, Sparkles, Square, Undo2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { assertParsableDocument, DocumentParseError, extractDocumentText } from "@canvas/lib/agent/document-text";
import { MAX_SCRIPT_IMPORT_CHARS, SCRIPT_IMPORT_ACCEPT, splitScriptForCanvas, splitScriptWithAi, type ScriptNodeInput } from "@canvas/lib/canvas/canvas-script-import";
import { cn } from "@canvas/lib/utils";
import { modelOptionLabel, resolveModelForCapability, selectableModelsByCapability, useConfigStore, useEffectiveConfig } from "@canvas/stores/use-config-store";

const key = (name: string) => `canvas.tools.importScript.${name}`;
const PREFACE = "preface";

type Row = ScriptNodeInput & { id: string; preview: string };

export function CanvasScriptImportDialog({ open, onClose, onImport }: { open: boolean; onClose: () => void; onImport: (items: ScriptNodeInput[]) => void }) {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const config = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const [content, setContent] = useState("");
    const [beforeAi, setBeforeAi] = useState<string | null>(null);
    const [fileTitle, setFileTitle] = useState("");
    const [chosenModel, setChosenModel] = useState("");
    const [reading, setReading] = useState(false);
    const [splitting, setSplitting] = useState(false);
    const [dragging, setDragging] = useState(false);
    const [expanded, setExpanded] = useState<string | null>(null);
    /** Rows whose checkbox differs from the default. */
    const [toggled, setToggled] = useState<Set<string>>(new Set());
    const inputRef = useRef<HTMLInputElement>(null);
    const abortRef = useRef<AbortController | null>(null);

    useEffect(() => () => abortRef.current?.abort(), []);

    const models = useMemo(() => selectableModelsByCapability(config, "text"), [config]);
    const model = models.includes(chosenModel) ? chosenModel : resolveModelForCapability(config, undefined, "text");
    const deferred = useDeferredValue(content);
    const busy = reading || splitting;
    const headingFor = (n: number) => t(key("episode"), { n });

    const buildRows = (text: string) => {
        const { preface, episodes } = splitScriptForCanvas(text);
        if (!text.trim()) return { rows: [] as Row[], count: 0 };
        if (!episodes.length) {
            const body = text.trim();
            return { rows: [{ id: "all", title: fileTitle || headingFor(1), content: body, preview: body }], count: 0 };
        }
        const rows: Row[] = episodes.map((episode, index) => ({
            id: `${index}:${episode.number}`,
            title: [headingFor(episode.number), episode.title].filter(Boolean).join(" "),
            content: `${episode.heading}\n${episode.body}`,
            preview: episode.body,
        }));
        if (preface) rows.unshift({ id: PREFACE, title: t(key("preface")), content: preface, preview: preface });
        return { rows, count: episodes.length };
    };

    // eslint-disable-next-line react-hooks/exhaustive-deps -- buildRows only reads these values
    const { rows, count } = useMemo(() => buildRows(deferred), [deferred, fileTitle, t]);
    // A one-line preface is usually just the show title.
    const checkedByDefault = (row: Row) => row.id !== PREFACE || row.content.length > 120;
    const isChecked = (row: Row) => checkedByDefault(row) !== toggled.has(row.id);
    const selected = rows.filter(isChecked);

    const reset = () => {
        setContent("");
        setBeforeAi(null);
        setFileTitle("");
        setExpanded(null);
        setToggled(new Set());
    };

    const loadFile = async (file?: File) => {
        if (!file || busy) return;
        setReading(true);
        try {
            assertParsableDocument(file.name, file.size);
            const text = await extractDocumentText(file.name, new Uint8Array(await file.arrayBuffer()));
            if (text.length > MAX_SCRIPT_IMPORT_CHARS) message.warning(t(key("truncated")));
            reset();
            setContent(text.slice(0, MAX_SCRIPT_IMPORT_CHARS));
            setFileTitle(file.name.replace(/\.[^.]+$/, ""));
        } catch (error) {
            const code = error instanceof DocumentParseError ? error.code : "corrupt";
            message.error(code === "unsupported" ? t(key("unsupported")) : t(`agent.composer.document.${code}`, { name: file.name, suggestion: error instanceof DocumentParseError ? error.suggestion : "" }));
        } finally {
            setReading(false);
        }
    };

    const runAiSplit = async () => {
        if (!model || !isAiConfigReady(config, model)) {
            openConfigDialog(true, "channels");
            message.warning(t("scriptsLibrary.aiNeedConfig"));
            return;
        }
        const controller = new AbortController();
        abortRef.current = controller;
        setSplitting(true);
        try {
            const next = await splitScriptWithAi({ content, config, model, headingFor, signal: controller.signal });
            if (controller.signal.aborted) return;
            const found = next ? splitScriptForCanvas(next).episodes.length : 0;
            if (found < 2) {
                message.warning(t(key("aiNone")));
                return;
            }
            setBeforeAi(content);
            setContent(next);
            setToggled(new Set());
            setExpanded(null);
            message.success(t(key("aiDone"), { count: found }));
        } catch (error) {
            if (!controller.signal.aborted) message.error(error instanceof Error ? error.message : t(key("aiFailed")));
        } finally {
            abortRef.current = null;
            setSplitting(false);
        }
    };

    const close = () => {
        abortRef.current?.abort();
        onClose();
    };

    const submit = () => {
        // Recompute so the last keystroke is never missed.
        const items = buildRows(content).rows.filter(isChecked).map(({ title, content: body }) => ({ title, content: body }));
        if (!items.length) return;
        onImport(items);
        message.success(t(key("done"), { count: items.length }));
        reset();
        onClose();
    };

    const allChecked = rows.every((row) => row.id === PREFACE || isChecked(row));
    const toggleAll = () => setToggled(new Set(rows.filter((row) => checkedByDefault(row) !== (!allChecked && (row.id !== PREFACE || isChecked(row)))).map((row) => row.id)));

    return (
        <Modal
            open={open}
            onCancel={close}
            centered
            width={1040}
            title={
                <span className="inline-flex items-center gap-2">
                    <ScrollText className="size-4" />
                    {t(key("title"))}
                </span>
            }
            modalRender={(node) => <div data-canvas-shortcuts-ignore>{node}</div>}
            footer={
                <div className="flex items-center justify-end gap-2">
                    <Button onClick={close}>{t("common.cancel")}</Button>
                    <Button type="primary" disabled={busy || !selected.length} onClick={submit}>
                        {selected.length ? t(key("submit"), { count: selected.length }) : t(key("submitEmpty"))}
                    </Button>
                </div>
            }
        >
            <input
                ref={inputRef}
                hidden
                type="file"
                accept={SCRIPT_IMPORT_ACCEPT}
                onChange={(event) => {
                    void loadFile(event.target.files?.[0]);
                    event.target.value = "";
                }}
            />
            <div
                className="grid h-[min(640px,calc(100vh-180px))] min-h-[360px] grid-rows-[minmax(0,1fr)_minmax(0,1fr)] gap-3 md:grid-cols-[minmax(0,1fr)_340px] md:grid-rows-1"
                onDragOver={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setDragging(true);
                }}
                onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
                }}
                onDrop={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setDragging(false);
                    void loadFile(event.dataTransfer.files[0]);
                }}
            >
                <div className={cn("flex min-h-0 flex-col overflow-hidden rounded-xl border border-border", dragging && "border-primary ring-2 ring-primary/20")}>
                    <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-2">
                        <Button size="small" type="text" icon={<FileUp className="size-3.5" />} loading={reading} disabled={splitting} onClick={() => inputRef.current?.click()}>
                            {t(key("upload"))}
                        </Button>
                        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{fileTitle || "TXT / MD / DOCX / PDF"}</span>
                        {beforeAi !== null ? (
                            <Button
                                size="small"
                                type="text"
                                icon={<Undo2 className="size-3.5" />}
                                disabled={busy}
                                onClick={() => {
                                    setContent(beforeAi);
                                    setBeforeAi(null);
                                    setToggled(new Set());
                                }}
                            >
                                {t(key("undoAi"))}
                            </Button>
                        ) : null}
                        {content ? (
                            <Button size="small" type="text" disabled={busy} onClick={reset}>
                                {t(key("clear"))}
                            </Button>
                        ) : null}
                    </div>
                    {splitting ? (
                        <div className="flex shrink-0 items-center gap-2 border-b border-border bg-muted/50 px-3 py-1.5 text-xs">
                            <Spin size="small" />
                            <span className="flex-1">{t(key("aiWorking"))}</span>
                            <Button size="small" icon={<Square className="size-3" />} onClick={() => abortRef.current?.abort()}>
                                {t(key("stop"))}
                            </Button>
                        </div>
                    ) : null}
                    <Input.TextArea
                        value={content}
                        onChange={(event) => setContent(event.target.value)}
                        maxLength={MAX_SCRIPT_IMPORT_CHARS}
                        readOnly={busy}
                        variant="borderless"
                        aria-label={t(key("title"))}
                        placeholder={t(key("placeholder"))}
                        className="thin-scrollbar min-h-0 flex-1 !resize-none !px-3 !py-2.5 !text-[13px] !leading-6"
                    />
                </div>

                <div className="flex min-h-0 flex-col rounded-xl border border-border">
                    <div className="flex h-10 shrink-0 items-center gap-1.5 border-b border-border px-3">
                        <span className="text-sm font-medium">{count ? t(key("preview"), { count }) : t(key("previewEmpty"))}</span>
                        <Popover
                            trigger="click"
                            title={t(key("helpTitle"))}
                            content={
                                <ul className="m-0 max-w-72 list-disc space-y-1 pl-4 text-xs leading-5">
                                    <li>{t(key("help1"))}</li>
                                    <li>{t(key("help2"))}</li>
                                    <li>{t(key("help3"))}</li>
                                </ul>
                            }
                        >
                            <button type="button" className="grid size-6 place-items-center rounded-full text-muted-foreground hover:text-foreground" aria-label={t(key("helpTitle"))}>
                                <CircleHelp className="size-3.5" />
                            </button>
                        </Popover>
                        {rows.length > 1 ? (
                            <Button size="small" type="link" style={{ marginLeft: "auto", paddingInline: 0 }} onClick={toggleAll}>
                                {t(key(allChecked ? "selectNone" : "selectAll"))}
                            </Button>
                        ) : null}
                    </div>

                    <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto p-2">
                        {!rows.length ? (
                            <div className="grid h-full place-items-center px-6 text-center text-xs leading-5 text-muted-foreground">{t(key("empty"))}</div>
                        ) : (
                            <>
                                {count < 2 ? <div className="mb-2 px-1 text-xs leading-5 text-muted-foreground">{t(key("noEpisodes"))}</div> : null}
                                <ul className="m-0 list-none space-y-1 p-0">
                                    {rows.map((row) => (
                                        <li key={row.id} className={cn("flex items-start gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-muted/60", expanded === row.id && "bg-muted/60")}>
                                            <Checkbox
                                                className="mt-0.5"
                                                checked={isChecked(row)}
                                                aria-label={row.title}
                                                onChange={() =>
                                                    setToggled((prev) => {
                                                        const next = new Set(prev);
                                                        if (!next.delete(row.id)) next.add(row.id);
                                                        return next;
                                                    })
                                                }
                                            />
                                            <button type="button" className="min-w-0 flex-1 text-left" aria-expanded={expanded === row.id} onClick={() => setExpanded(expanded === row.id ? null : row.id)}>
                                                <span className="flex items-baseline justify-between gap-2">
                                                    <span className="truncate text-[13px] font-medium">{row.title}</span>
                                                    <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{t(key("chars"), { count: row.content.length })}</span>
                                                </span>
                                                {expanded === row.id ? (
                                                    <span className="mt-1 block whitespace-pre-wrap break-words text-xs leading-5 text-muted-foreground">
                                                        {row.preview.length > 240 ? `${row.preview.slice(0, 240)}…` : row.preview}
                                                    </span>
                                                ) : null}
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            </>
                        )}
                    </div>

                    {rows.length > 0 && count < 2 ? (
                        <div className="flex shrink-0 gap-2 border-t border-border p-2.5">
                            <Select
                                className="min-w-0 flex-1"
                                value={model || undefined}
                                onChange={setChosenModel}
                                options={models.map((value) => ({ value, label: modelOptionLabel(config, value) }))}
                                placeholder={t("settingsPanels.model.select")}
                                showSearch optionFilterProp="label"
                                disabled={busy}
                            />
                            <Button icon={<Sparkles className="size-3.5" />} loading={splitting} disabled={reading} onClick={() => void runAiSplit()}>
                                {t(key("aiSplit"))}
                            </Button>
                        </div>
                    ) : null}
                </div>
            </div>
        </Modal>
    );
}
