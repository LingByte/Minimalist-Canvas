import { useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { ProjectFileTree } from "@canvas/components/project/file-tree/project-file-tree";
import FileIcon from "@canvas/components/project/file-tree/FileIcon";
import { ProjectFilePreview } from "@canvas/components/project/project-file-preview";
import { canvasThemes } from "@canvas/lib/canvas-theme";
import { useProjectWorkspaceModeStore } from "@canvas/stores/use-project-workspace-mode-store";
import { useThemeStore } from "@canvas/stores/use-theme-store";

import "@canvas/styles/project-editor-tabs.css";

const TREE_WIDTH_MIN = 180;
const TREE_WIDTH_MAX = 480;
const TREE_WIDTH_DEFAULT = 260;
const TREE_WIDTH_STORAGE_KEY = "mc.editor.treeWidth";

type EditorTab = {
    path: string;
    dirty: boolean;
};

function tabLabel(path: string) {
    const parts = path.replace(/\\/g, "/").split("/").filter(Boolean);
    return parts.at(-1) || path;
}

function readStoredTreeWidth() {
    if (typeof window === "undefined") return TREE_WIDTH_DEFAULT;
    const raw = window.localStorage.getItem(TREE_WIDTH_STORAGE_KEY);
    const parsed = raw ? Number(raw) : NaN;
    if (!Number.isFinite(parsed)) return TREE_WIDTH_DEFAULT;
    return Math.min(TREE_WIDTH_MAX, Math.max(TREE_WIDTH_MIN, parsed));
}

/**
 * CinyuVerse-style editor workbench: resizable file tree | multi-tab preview.
 */
export function ProjectEditorShell({
    projectId,
    title,
    onOpenFolder,
}: {
    projectId: string;
    title: string;
    onOpenFolder?: () => void;
}) {
    const { t } = useTranslation();
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const [tabs, setTabs] = useState<EditorTab[]>([]);
    const [activePath, setActivePath] = useState<string | null>(null);
    const [treeWidth, setTreeWidth] = useState(TREE_WIDTH_DEFAULT);
    const [resizing, setResizing] = useState(false);
    const [treePulse, setTreePulse] = useState(false);
    const dragStartX = useRef(0);
    const dragStartWidth = useRef(TREE_WIDTH_DEFAULT);
    const treeColRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        setTreeWidth(readStoredTreeWidth());
    }, []);

    useEffect(() => {
        if (typeof window === "undefined") return;
        window.localStorage.setItem(TREE_WIDTH_STORAGE_KEY, String(Math.round(treeWidth)));
    }, [treeWidth]);

    const openFile = useCallback((path: string) => {
        setTabs((prev) => (prev.some((tab) => tab.path === path) ? prev : [...prev, { path, dirty: false }]));
        setActivePath(path);
    }, []);

    const pendingOpenPath = useProjectWorkspaceModeStore((state) => state.pendingOpenPath);
    const consumePendingOpenPath = useProjectWorkspaceModeStore((state) => state.consumePendingOpenPath);

    useEffect(() => {
        if (!pendingOpenPath) return;
        const path = consumePendingOpenPath();
        if (path) openFile(path);
    }, [consumePendingOpenPath, openFile, pendingOpenPath]);

    const requestFileTreeFocus = useProjectWorkspaceModeStore((state) => state.requestFileTreeFocus);

    const focusFileTree = useCallback(() => {
        setTreePulse(true);
        requestFileTreeFocus();
        treeColRef.current?.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" });
        const focusable = treeColRef.current?.querySelector<HTMLElement>("button, [tabindex], input, [role='tree']");
        focusable?.focus?.();
        window.setTimeout(() => setTreePulse(false), 900);
    }, [requestFileTreeFocus]);

    const closeTab = useCallback((path: string, event?: MouseEvent) => {
        event?.stopPropagation();
        setTabs((prev) => {
            const index = prev.findIndex((tab) => tab.path === path);
            if (index < 0) return prev;
            const next = prev.filter((tab) => tab.path !== path);
            setActivePath((current) => {
                if (current !== path) return current;
                const neighbor = next[Math.min(index, next.length - 1)];
                return neighbor?.path ?? null;
            });
            return next;
        });
    }, []);

    const setTabDirty = useCallback((path: string, dirty: boolean) => {
        setTabs((prev) => {
            const current = prev.find((tab) => tab.path === path);
            if (!current || current.dirty === dirty) return prev;
            return prev.map((tab) => (tab.path === path ? { ...tab, dirty } : tab));
        });
    }, []);

    const handleDirtyChange = useCallback(
        (dirty: boolean) => {
            if (activePath) setTabDirty(activePath, dirty);
        },
        [activePath, setTabDirty],
    );

    const onResizePointerDown = useCallback(
        (event: ReactPointerEvent<HTMLDivElement>) => {
            event.preventDefault();
            dragStartX.current = event.clientX;
            dragStartWidth.current = treeWidth;
            setResizing(true);
            event.currentTarget.setPointerCapture(event.pointerId);
        },
        [treeWidth],
    );

    useEffect(() => {
        if (!resizing) return;
        const onMove = (event: PointerEvent) => {
            const next = dragStartWidth.current + (event.clientX - dragStartX.current);
            setTreeWidth(Math.min(TREE_WIDTH_MAX, Math.max(TREE_WIDTH_MIN, next)));
        };
        const onUp = () => setResizing(false);
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
        return () => {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            window.removeEventListener("pointercancel", onUp);
            document.body.style.cursor = "";
            document.body.style.userSelect = "";
        };
    }, [resizing]);

    return (
        <div className="mc-editor-shell" style={{ color: theme.node.text, background: theme.canvas.background }}>
            <div
                ref={treeColRef}
                className={`mc-editor-tree-col${treePulse ? " ring-2 ring-black/20 dark:ring-white/25" : ""}`}
                style={{ width: treeWidth, background: theme.node.panel }}
            >
                <ProjectFileTree
                    projectId={projectId}
                    title={title}
                    selectedPath={activePath}
                    onOpenFile={openFile}
                />
                <div
                    className="mc-editor-tree-resizer"
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={t("canvas.editor.resizeTree")}
                    aria-valuemin={TREE_WIDTH_MIN}
                    aria-valuemax={TREE_WIDTH_MAX}
                    aria-valuenow={Math.round(treeWidth)}
                    onPointerDown={onResizePointerDown}
                />
            </div>

            <div className="mc-editor-main">
                {tabs.length > 0 ? (
                    <div className="mc-editor-tabs" role="tablist" aria-label="Open files">
                        {tabs.map((tab) => {
                            const active = tab.path === activePath;
                            return (
                                <div
                                    key={tab.path}
                                    role="tab"
                                    aria-selected={active}
                                    className={`mc-editor-tab${active ? " is-active" : ""}`}
                                    title={tab.path}
                                    onClick={() => setActivePath(tab.path)}
                                    onAuxClick={(event) => {
                                        if (event.button === 1) closeTab(tab.path, event);
                                    }}
                                >
                                    <span className="mc-editor-tab-icon" aria-hidden>
                                        <FileIcon filePath={tabLabel(tab.path)} isFolder={false} isOpen={false} />
                                    </span>
                                    <span className="mc-editor-tab-title">
                                        {tabLabel(tab.path)}
                                        {tab.dirty ? <span className="mc-editor-tab-dirty"> *</span> : null}
                                    </span>
                                    <button
                                        type="button"
                                        className="mc-editor-tab-close"
                                        aria-label={`Close ${tabLabel(tab.path)}`}
                                        onClick={(event) => closeTab(tab.path, event)}
                                    >
                                        <X className="size-3" strokeWidth={2} />
                                    </button>
                                </div>
                            );
                        })}
                    </div>
                ) : null}

                <div className="mc-editor-main-body">
                    <ProjectFilePreview
                        projectId={projectId}
                        title={title}
                        relativePath={activePath}
                        onBrowseFiles={focusFileTree}
                        onOpenFolder={onOpenFolder}
                        onOpenFile={openFile}
                        onDirtyChange={handleDirtyChange}
                    />
                </div>
            </div>
        </div>
    );
}
