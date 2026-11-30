import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { markdown } from "@codemirror/lang-markdown";
import { json } from "@codemirror/lang-json";
import { javascript } from "@codemirror/lang-javascript";
import { EditorView } from "@codemirror/view";
import { Code2, Eye, FileText, FileWarning, Image as ImageIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
    getFilePreviewKind,
    getLanguageFromPath,
    isBinaryContentError,
    isMarkdownFile,
} from "@canvas/lib/file-preview-kind";
import { readWorkspaceBytes, readWorkspaceTextFile, writeWorkspaceTextFile } from "@canvas/lib/project-workspace-fs";
import { isTauri } from "@canvas/services/fs-store";
import { useThemeStore } from "@canvas/stores/use-theme-store";
import { ProjectWorkspaceWelcome } from "@canvas/components/project/project-workspace-welcome";

const LazyMarkdown = lazy(async () => {
    const { MarkdownFilePreview } = await import("@canvas/components/project/markdown-file-preview");
    return { default: MarkdownFilePreview };
});

const markdownRenderStateMap = new Map<string, boolean>();

function getPathSegments(filePath: string): string[] {
    return filePath
        .replace(/\\/g, "/")
        .split("/")
        .filter((segment) => segment.length > 0);
}

function languageExtension(filePath: string) {
    const lang = getLanguageFromPath(filePath);
    if (lang === "markdown") return [markdown()];
    if (lang === "json") return [json()];
    if (lang === "javascript" || lang === "typescript") return [javascript({ typescript: lang === "typescript" })];
    return [];
}

/** Dense editor chrome closer to CinyuVerse Monaco preview. */
const previewEditorTheme = EditorView.theme({
    "&": {
        height: "100%",
        fontSize: "12px",
    },
    ".cm-scroller": {
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
        lineHeight: "1.55",
    },
    ".cm-gutters": {
        borderRight: "none",
        backgroundColor: "transparent",
    },
    ".cm-lineNumbers .cm-gutterElement": {
        minWidth: "2.5rem",
        padding: "0 8px 0 4px",
        opacity: "0.45",
    },
    ".cm-activeLineGutter": {
        backgroundColor: "transparent",
        opacity: "0.85",
    },
    ".cm-content": {
        padding: "8px 0",
    },
});

function PreviewPlaceholder({
    icon: Icon,
    title,
    description,
}: {
    icon: ComponentType<{ className?: string }>;
    title: string;
    description: string;
}) {
    return (
        <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center opacity-70">
            <Icon className="h-10 w-10 opacity-50" />
            <div className="space-y-1">
                <p className="text-sm font-medium opacity-100">{title}</p>
                <p className="text-xs">{description}</p>
            </div>
        </div>
    );
}

function FilePreviewLoading({ fileName }: { fileName: string }) {
    const { t } = useTranslation();
    return (
        <div className="grid h-full place-items-center text-sm opacity-55">
            {t("canvas.editor.previewLoadingNamed", { name: fileName })}
        </div>
    );
}

/**
 * Center-pane preview — CinyuVerse DockviewPreviewPanel chrome
 * (crumbs, MD Source/Preview, image/PDF, dirty *, Cmd/Ctrl+S).
 * Source editor uses CodeMirror (Monaco workers are incompatible with Rsbuild here).
 */
export function ProjectFilePreview({
    projectId,
    title,
    relativePath,
    onDirtyChange,
    onBrowseFiles,
    onOpenFolder,
    onOpenFile,
}: {
    projectId: string;
    title?: string;
    relativePath: string | null;
    onDirtyChange?: (dirty: boolean) => void;
    onBrowseFiles?: () => void;
    onOpenFolder?: () => void;
    onOpenFile?: (path: string) => void;
}) {
    const { t } = useTranslation();
    const colorTheme = useThemeStore((state) => state.theme);
    const isDark = colorTheme === "dark";
    const [content, setContent] = useState<string | null>(null);
    const [draft, setDraft] = useState("");
    const [assetUrl, setAssetUrl] = useState<string | null>(null);
    const [isLoading, setIsLoading] = useState(false);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [isDirty, setIsDirty] = useState(false);
    const [isRendered, setIsRendered] = useState(false);

    const onDirtyChangeRef = useRef(onDirtyChange);
    onDirtyChangeRef.current = onDirtyChange;
    useEffect(() => {
        onDirtyChangeRef.current?.(isDirty);
    }, [isDirty]);

    const previewKind = useMemo(() => getFilePreviewKind(relativePath), [relativePath]);
    const isMd = relativePath ? isMarkdownFile(relativePath) : false;
    const pathSegments = useMemo(() => (relativePath ? getPathSegments(relativePath) : []), [relativePath]);
    const extensions = useMemo(
        () => [
            ...(relativePath ? languageExtension(relativePath) : []),
            EditorView.lineWrapping,
            previewEditorTheme,
        ],
        [relativePath],
    );

    useEffect(() => {
        if (relativePath) setIsRendered(markdownRenderStateMap.get(relativePath) ?? true);
        else setIsRendered(false);
    }, [relativePath]);

    useEffect(() => {
        if (relativePath && isMd) markdownRenderStateMap.set(relativePath, isRendered);
    }, [relativePath, isMd, isRendered]);

    useEffect(() => {
        return () => {
            if (assetUrl) URL.revokeObjectURL(assetUrl);
        };
    }, [assetUrl]);

    useEffect(() => {
        let cancelled = false;
        setIsDirty(false);
        setErrorMessage(null);
        setContent(null);
        setDraft("");
        setAssetUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return null;
        });

        if (!relativePath) return;
        if (!isTauri()) {
            setErrorMessage(t("canvas.editor.previewDesktopOnly"));
            return;
        }

        setIsLoading(true);
        void (async () => {
            try {
                if (previewKind === "image" || previewKind === "pdf") {
                    const bytes = await readWorkspaceBytes(projectId, relativePath);
                    if (cancelled) return;
                    const blob = new Blob([Uint8Array.from(bytes)], {
                        type: previewKind === "pdf" ? "application/pdf" : undefined,
                    });
                    setAssetUrl(URL.createObjectURL(blob));
                    return;
                }
                const text = await readWorkspaceTextFile(projectId, relativePath);
                if (cancelled) return;
                setContent(text);
                setDraft(text);
            } catch (error) {
                if (cancelled) return;
                if (isBinaryContentError(error)) {
                    setErrorMessage(t("canvas.editor.previewBinary"));
                    return;
                }
                setErrorMessage(error instanceof Error ? error.message : String(error));
            } finally {
                if (!cancelled) setIsLoading(false);
            }
        })();

        return () => {
            cancelled = true;
        };
    }, [previewKind, projectId, relativePath, t]);

    const saveCurrent = useCallback(async () => {
        if (!relativePath || previewKind !== "text") return;
        await writeWorkspaceTextFile(projectId, relativePath, draft);
        setContent(draft);
        setIsDirty(false);
    }, [draft, previewKind, projectId, relativePath]);

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "s") return;
            if (previewKind !== "text" || !relativePath) return;
            event.preventDefault();
            void saveCurrent().catch((error) => console.warn("[preview] save failed", error));
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [previewKind, relativePath, saveCurrent]);

    const handleMouseDown = useCallback(
        (event: React.MouseEvent) => {
            if (event.button === 1 && isMd && previewKind === "text") {
                event.preventDefault();
                setIsRendered((prev) => !prev);
            }
        },
        [isMd, previewKind],
    );

    if (!relativePath) {
        return (
            <ProjectWorkspaceWelcome
                projectId={projectId}
                title={title || t("canvas.projectPage.untitledCanvas")}
                onBrowseFiles={onBrowseFiles}
                onOpenFolder={onOpenFolder}
                onOpenFile={onOpenFile}
            />
        );
    }

    const effectiveKind = errorMessage && /binary/i.test(errorMessage) ? "binary" : previewKind;
    const showSourceEditor = effectiveKind === "text" && !errorMessage && !(isMd && isRendered) && content !== null;

    return (
        <div className="flex h-full w-full flex-col bg-background" data-panel="preview" onMouseDownCapture={handleMouseDown}>
            <div className="flex shrink-0 items-center gap-2 border-b border-black/10 px-2 py-1 text-xs dark:border-white/10">
                <div
                    className="flex min-w-0 flex-1 items-center overflow-x-auto whitespace-nowrap opacity-60"
                    title={relativePath}
                >
                    {pathSegments.map((segment, index) => (
                        <span key={`${segment}-${index}`} className="flex items-center">
                            {index > 0 ? <span className="mx-1 opacity-40">/</span> : null}
                            <span className={index === pathSegments.length - 1 ? "opacity-100" : ""}>{segment}</span>
                        </span>
                    ))}
                    {isDirty ? <span className="ml-1 shrink-0 text-amber-500">*</span> : null}
                </div>
                {isMd && effectiveKind === "text" ? (
                    <button
                        type="button"
                        className="raised-control flex select-none items-center gap-1 rounded-md border border-black/10 bg-black/[0.03] px-1.5 py-0.5 text-[10px] dark:border-white/15 dark:bg-white/[0.06]"
                        title={t("canvas.editor.togglePreview")}
                        onClick={() => setIsRendered((prev) => !prev)}
                    >
                        {isRendered ? (
                            <>
                                <Eye className="h-3 w-3" />
                                Preview
                            </>
                        ) : (
                            <>
                                <Code2 className="h-3 w-3" />
                                Source
                            </>
                        )}
                    </button>
                ) : null}
            </div>

            <div className="min-h-0 flex-1">
                {isLoading ? <FilePreviewLoading fileName={relativePath} /> : null}

                {!isLoading && effectiveKind === "binary" ? (
                    <PreviewPlaceholder icon={FileWarning} title={t("canvas.editor.previewBinaryTitle")} description={errorMessage || t("canvas.editor.previewBinary")} />
                ) : null}

                {!isLoading && effectiveKind === "image" ? (
                    assetUrl ? (
                        <div className="flex h-full items-center justify-center overflow-auto bg-black/[0.03] p-4 dark:bg-white/[0.03]">
                            <img src={assetUrl} alt={relativePath} className="max-h-full max-w-full object-contain shadow-sm" />
                        </div>
                    ) : (
                        <PreviewPlaceholder icon={ImageIcon} title={t("canvas.editor.previewImageUnavailable")} description={errorMessage || ""} />
                    )
                ) : null}

                {!isLoading && effectiveKind === "pdf" ? (
                    assetUrl ? (
                        <div className="h-full p-3">
                            <object data={assetUrl} type="application/pdf" className="h-full w-full rounded-lg border border-black/10 bg-white shadow-sm dark:border-white/10">
                                <iframe src={assetUrl} title={relativePath} className="h-full w-full rounded-lg border-0" />
                            </object>
                        </div>
                    ) : (
                        <PreviewPlaceholder icon={FileText} title={t("canvas.editor.previewPdfUnavailable")} description={errorMessage || ""} />
                    )
                ) : null}

                {!isLoading && effectiveKind === "text" && errorMessage ? (
                    <PreviewPlaceholder icon={FileWarning} title={t("canvas.editor.previewFailed")} description={errorMessage} />
                ) : null}

                {!isLoading && effectiveKind === "text" && !errorMessage && isMd && isRendered ? (
                    <Suspense fallback={<FilePreviewLoading fileName={relativePath} />}>
                        <LazyMarkdown value={draft || content || ""} />
                    </Suspense>
                ) : null}

                {!isLoading && showSourceEditor ? (
                    <CodeMirror
                        key={relativePath}
                        value={draft}
                        height="100%"
                        theme={isDark ? "dark" : "light"}
                        extensions={extensions}
                        basicSetup={{
                            lineNumbers: true,
                            foldGutter: true,
                            highlightActiveLine: true,
                        }}
                        onChange={(value) => {
                            setDraft(value);
                            setIsDirty(value !== (content ?? ""));
                        }}
                        style={{ height: "100%", fontSize: 12 }}
                    />
                ) : null}
            </div>
        </div>
    );
}
