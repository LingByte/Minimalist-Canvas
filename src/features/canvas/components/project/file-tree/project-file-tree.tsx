import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, FilePlus, FolderPlus, RefreshCw, SquareMinus } from "lucide-react";
import { useTranslation } from "react-i18next";

import FileIcon from "./FileIcon";
import type { FileTreeNode } from "./file-tree-types";
import { EMPTY_DIRECTORIES } from "./file-tree-constants";
import {
    buildTree,
    deriveFileTreeEntries,
    deriveFileTreeNodeViewState,
    ensureFileTreeParentFolderExpanded,
    expandFileTreeFoldersForSelection,
    getFileTreeExpansionPaths,
    parentRelativePath,
    resolveWorkspaceRootLabel,
    toggleFileTreeFolder,
} from "./file-tree-utils";
import { canvasWorkspaceDir, isTauri } from "@canvas/services/fs-store";
import {
    buildWorkspaceChildRelativePath,
    createWorkspaceDirectory,
    createWorkspaceFile,
    listWorkspaceChildren,
} from "@canvas/lib/project-workspace-fs";
import { useProjectWorkspaceModeStore } from "@canvas/stores/use-project-workspace-mode-store";

import "@canvas/styles/file-tree/file-tree-base.css";
import "@canvas/styles/file-tree/file-tree-bridge.css";

type ProjectFileTreeProps = {
    projectId: string;
    title: string;
    selectedPath: string | null;
    onOpenFile: (relativePath: string) => void;
};

type InlineCreate = {
    type: "file" | "folder";
    parent: string;
};

/**
 * CinyuVerse FileTreePanel host (lazy dirs, silent empty expand, root actions).
 * Listing via Tauri plugin-fs instead of Rust file_tree commands.
 */
export function ProjectFileTree({ projectId, title, selectedPath, onOpenFile }: ProjectFileTreeProps) {
    const { t } = useTranslation();
    const treeFocusNonce = useProjectWorkspaceModeStore((state) => state.treeFocusNonce);
    const [workspacePath, setWorkspacePath] = useState("");
    const [files, setFiles] = useState<string[]>([]);
    const [directories, setDirectories] = useState<string[]>(EMPTY_DIRECTORIES);
    const [lazyFiles, setLazyFiles] = useState<string[]>([]);
    const [lazyDirectories, setLazyDirectories] = useState<string[]>([]);
    const [expandedFolders, setExpandedFolders] = useState<Set<string>>(() => new Set());
    const [loadingLazyDirectories, setLoadingLazyDirectories] = useState<Set<string>>(() => new Set());
    const [loadedLazyDirectories, setLoadedLazyDirectories] = useState<Set<string>>(() => new Set());
    const [lazyDirectoryLoadErrors, setLazyDirectoryLoadErrors] = useState<Map<string, string>>(() => new Map());
    const [rootExpanded, setRootExpanded] = useState(true);
    const [isLoading, setIsLoading] = useState(false);
    const [refreshToken, setRefreshToken] = useState(0);
    const [selectedNodePath, setSelectedNodePath] = useState<string | null>(null);
    const [inlineCreate, setInlineCreate] = useState<InlineCreate | null>(null);
    const [inlineName, setInlineName] = useState("");
    const inlineInputRef = useRef<HTMLInputElement | null>(null);
    const panelRef = useRef<HTMLElement | null>(null);
    const lastTreeFocusNonce = useRef(0);
    const loadedLazyDirectoriesRef = useRef(loadedLazyDirectories);
    const loadingLazyDirectoriesRef = useRef(loadingLazyDirectories);
    const loadLazyDirectoryChildrenRef = useRef<(relativeDir: string) => Promise<void>>(async () => undefined);

    useEffect(() => {
        loadedLazyDirectoriesRef.current = loadedLazyDirectories;
    }, [loadedLazyDirectories]);
    useEffect(() => {
        loadingLazyDirectoriesRef.current = loadingLazyDirectories;
    }, [loadingLazyDirectories]);

    const loadRoot = useCallback(async () => {
        if (!isTauri() || !projectId) {
            setFiles([]);
            setDirectories([]);
            setWorkspacePath("");
            return;
        }
        setIsLoading(true);
        try {
            const root = await canvasWorkspaceDir(projectId);
            setWorkspacePath(root);
            const listing = await listWorkspaceChildren(projectId, "");
            setFiles(listing.files);
            setDirectories(listing.directories);
            setLazyFiles([]);
            setLazyDirectories([]);
            setLazyDirectoryLoadErrors(new Map());
            setLoadedLazyDirectories(new Set());
            setLoadingLazyDirectories(new Set());
            loadedLazyDirectoriesRef.current = new Set();
            loadingLazyDirectoriesRef.current = new Set();
            setExpandedFolders(new Set());
        } catch (error) {
            console.warn("[project-file-tree] root list failed", error);
            setFiles([]);
            setDirectories([]);
        } finally {
            setIsLoading(false);
        }
    }, [projectId]);

    useEffect(() => {
        void loadRoot();
    }, [loadRoot, refreshToken]);

    useEffect(() => {
        if (!treeFocusNonce || treeFocusNonce === lastTreeFocusNonce.current) return;
        lastTreeFocusNonce.current = treeFocusNonce;
        setRootExpanded(true);
        setSelectedNodePath("");
        panelRef.current?.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" });
        const focusable = panelRef.current?.querySelector<HTMLElement>("button.file-tree-row.is-root, button.file-tree-row");
        window.setTimeout(() => focusable?.focus?.(), 0);
    }, [treeFocusNonce]);

    const loadLazyDirectoryChildren = useCallback(
        async (relativeDir: string) => {
            if (!projectId) return;
            if (loadedLazyDirectoriesRef.current.has(relativeDir) || loadingLazyDirectoriesRef.current.has(relativeDir)) {
                return;
            }
            setLoadingLazyDirectories((prev) => {
                const next = new Set(prev);
                next.add(relativeDir);
                loadingLazyDirectoriesRef.current = next;
                return next;
            });
            setLazyDirectoryLoadErrors((prev) => {
                const next = new Map(prev);
                next.delete(relativeDir);
                return next;
            });
            try {
                const listing = await listWorkspaceChildren(projectId, relativeDir);
                setLazyFiles((prev) => {
                    const next = new Set(prev);
                    listing.files.forEach((path) => next.add(path));
                    return Array.from(next);
                });
                setLazyDirectories((prev) => {
                    const next = new Set(prev);
                    listing.directories.forEach((path) => next.add(path));
                    return Array.from(next);
                });
                setLoadedLazyDirectories((prev) => {
                    const next = new Set(prev);
                    next.add(relativeDir);
                    loadedLazyDirectoriesRef.current = next;
                    return next;
                });
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                setLazyDirectoryLoadErrors((prev) => new Map(prev).set(relativeDir, message));
            } finally {
                setLoadingLazyDirectories((prev) => {
                    const next = new Set(prev);
                    next.delete(relativeDir);
                    loadingLazyDirectoriesRef.current = next;
                    return next;
                });
            }
        },
        [projectId],
    );

    useEffect(() => {
        loadLazyDirectoryChildrenRef.current = loadLazyDirectoryChildren;
    }, [loadLazyDirectoryChildren]);

    // Reveal active editor file in the tree (CinyuVerse revealInTree).
    useEffect(() => {
        if (!selectedPath) return;
        setSelectedNodePath(selectedPath);
        setExpandedFolders((prev) => expandFileTreeFoldersForSelection(prev, selectedPath, "file"));
        getFileTreeExpansionPaths(selectedPath, "file").forEach((path) => {
            void loadLazyDirectoryChildrenRef.current(path);
        });
        setRootExpanded(true);
    }, [selectedPath]);

    const entries = useMemo(
        () =>
            deriveFileTreeEntries({
                files,
                directories,
                lazyFiles,
                lazyDirectories,
                lazyLoadAllDirectories: true,
            }),
        [directories, files, lazyDirectories, lazyFiles],
    );

    const { nodes, folderPaths } = useMemo(
        () => buildTree(entries.mergedFiles, entries.mergedDirectories, entries.effectiveLazyLoadableDirectories),
        [entries],
    );

    const displayNodes = useMemo(() => {
        const mark = (list: FileTreeNode[]): FileTreeNode[] =>
            list.map((node) =>
                node.type === "folder" ? { ...node, isLazyLoadable: true, children: mark(node.children) } : node,
            );
        return mark(nodes);
    }, [nodes]);

    const workspaceRootLabel = useMemo(
        () => resolveWorkspaceRootLabel(workspacePath || title, title),
        [title, workspacePath],
    );

    const hasFolders = folderPaths.size > 0;
    const allVisibleExpanded = hasFolders && [...folderPaths].every((path) => expandedFolders.has(path));

    const findNodeType = useCallback(
        (path: string): "file" | "folder" | null => {
            const walk = (list: FileTreeNode[]): "file" | "folder" | null => {
                for (const node of list) {
                    if (node.path === path) return node.type;
                    if (node.type === "folder") {
                        const found = walk(node.children);
                        if (found) return found;
                    }
                }
                return null;
            };
            return walk(displayNodes);
        },
        [displayNodes],
    );

    const selectedParentFolder = useMemo(() => {
        if (!selectedNodePath) return "";
        const type = findNodeType(selectedNodePath);
        if (type === "folder") return selectedNodePath;
        return parentRelativePath(selectedNodePath);
    }, [findNodeType, selectedNodePath]);

    const toggleFolder = useCallback((path: string) => {
        setExpandedFolders((prev) => toggleFileTreeFolder(prev, path));
    }, []);

    const toggleAllFolders = useCallback(() => {
        if (!hasFolders) return;
        if (allVisibleExpanded) {
            setExpandedFolders(new Set());
            return;
        }
        setExpandedFolders(new Set(folderPaths));
        folderPaths.forEach((path) => {
            void loadLazyDirectoryChildren(path);
        });
    }, [allVisibleExpanded, folderPaths, hasFolders, loadLazyDirectoryChildren]);

    const openInlineCreate = useCallback(
        (type: "file" | "folder") => {
            const parent = selectedParentFolder;
            if (parent) {
                setExpandedFolders((prev) => ensureFileTreeParentFolderExpanded(prev, parent));
                void loadLazyDirectoryChildren(parent);
            }
            setInlineCreate({ type, parent });
            setInlineName("");
            requestAnimationFrame(() => inlineInputRef.current?.focus());
        },
        [loadLazyDirectoryChildren, selectedParentFolder],
    );

    const cancelInlineCreate = useCallback(() => {
        setInlineCreate(null);
        setInlineName("");
    }, []);

    const confirmInlineCreate = useCallback(async () => {
        if (!inlineCreate || !projectId) return;
        const fallback = inlineCreate.type === "file" ? "untitled" : "untitled";
        const relativePath = buildWorkspaceChildRelativePath(inlineCreate.parent, inlineName, fallback);
        try {
            if (inlineCreate.type === "file") {
                await createWorkspaceFile(projectId, relativePath);
                onOpenFile(relativePath);
            } else {
                await createWorkspaceDirectory(projectId, relativePath);
                setExpandedFolders((prev) => new Set(prev).add(relativePath));
                setSelectedNodePath(relativePath);
            }
            setRefreshToken((value) => value + 1);
        } catch (error) {
            console.warn("[project-file-tree] create failed", error);
        } finally {
            setInlineCreate(null);
            setInlineName("");
        }
    }, [inlineCreate, inlineName, onOpenFile, projectId]);

    const renderInlineNewInput = (type: "file" | "folder", depth: number) => {
        const fallback = type === "file" ? "untitled" : "untitled";
        return (
            <div key={`__inline-new-${type}`} className="file-tree-row-wrap">
                <div className="file-tree-row is-file file-tree-inline-new-row" style={{ paddingLeft: `${depth * 10}px` }}>
                    <span className="file-tree-spacer" aria-hidden />
                    <span className="file-tree-icon" aria-hidden>
                        <FileIcon filePath={fallback} isFolder={type === "folder"} isOpen={false} />
                    </span>
                    <input
                        ref={inlineInputRef}
                        className="file-tree-inline-input"
                        value={inlineName}
                        placeholder={fallback}
                        onChange={(event) => setInlineName(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === "Escape") {
                                event.preventDefault();
                                cancelInlineCreate();
                            }
                            if (event.key === "Enter") {
                                event.preventDefault();
                                void confirmInlineCreate();
                            }
                        }}
                        onBlur={() => {
                            void confirmInlineCreate();
                        }}
                    />
                </div>
            </div>
        );
    };

    const renderNode = (node: FileTreeNode, depth: number) => {
        const {
            isFolder,
            isLazyFolder,
            hasChildren,
            canExpand,
            isExpanded,
            isLazyLoading,
            lazyLoadError,
            rowClassName,
        } = deriveFileTreeNodeViewState({
            node,
            expandedFolders,
            loadingLazyDirectories,
            loadedLazyDirectories,
            lazyDirectoryLoadErrors,
            selectedNodePath,
        });

        const creatingHere = inlineCreate?.parent === node.path;

        return (
            <div key={node.path}>
                <div className="file-tree-row-wrap">
                    <button
                        type="button"
                        className={rowClassName}
                        style={{ paddingLeft: `${depth * 10}px` }}
                        onClick={() => {
                            if (isFolder) {
                                setSelectedNodePath(node.path);
                                if (!canExpand) return;
                                const shouldExpand = !expandedFolders.has(node.path);
                                toggleFolder(node.path);
                                if (shouldExpand) void loadLazyDirectoryChildren(node.path);
                                return;
                            }
                            setSelectedNodePath(node.path);
                            onOpenFile(node.path);
                        }}
                    >
                        {isFolder && canExpand ? (
                            <span className={`file-tree-chevron${isExpanded ? " is-open" : ""}`} aria-hidden>
                                <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} />
                            </span>
                        ) : (
                            <span className="file-tree-spacer" aria-hidden />
                        )}
                        <span className="file-tree-icon" aria-hidden>
                            <FileIcon filePath={node.name} isFolder={isFolder} isOpen={isExpanded} />
                        </span>
                        <span className="file-tree-name">{node.name}</span>
                    </button>
                </div>

                {/* CinyuVerse: children / inline create share one block */}
                {isFolder && isExpanded && (hasChildren || creatingHere) ? (
                    <div className="file-tree-children">
                        {creatingHere && inlineCreate?.type === "folder"
                            ? renderInlineNewInput("folder", depth + 1)
                            : null}
                        {creatingHere && inlineCreate?.type === "file"
                            ? renderInlineNewInput("file", depth + 1)
                            : null}
                        {node.children.map((child) => renderNode(child, depth + 1))}
                    </div>
                ) : null}

                {/* CinyuVerse: empty lazy folder shows loading/error only — never an "empty" label */}
                {isLazyFolder && isExpanded && node.children.length === 0 && !creatingHere ? (
                    <div className="file-tree-children">
                        {isLazyLoading ? (
                            <div className="file-tree-lazy-state">{t("canvas.editor.treeLoading")}</div>
                        ) : lazyLoadError ? (
                            <button
                                type="button"
                                className="file-tree-lazy-retry"
                                onClick={() => void loadLazyDirectoryChildren(node.path)}
                                title={lazyLoadError}
                            >
                                {t("canvas.editor.treeRetry")}
                            </button>
                        ) : null}
                    </div>
                ) : null}
            </div>
        );
    };

    return (
        <aside ref={panelRef} className="diff-panel file-tree-panel mc-file-tree">
            <div className="file-tree-top-zone">
                <div className="file-tree-root-row">
                    <div className="file-tree-root-wrap">
                        <button
                            type="button"
                            className={`file-tree-row is-folder is-root${selectedNodePath === "" ? " is-selected" : ""}`}
                            onClick={() => {
                                setSelectedNodePath("");
                                setRootExpanded((prev) => !prev);
                            }}
                        >
                            <span className={`file-tree-chevron${rootExpanded ? " is-open" : ""}`} aria-hidden>
                                <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} />
                            </span>
                            <span className="file-tree-name">{workspaceRootLabel}</span>
                        </button>
                    </div>
                    <div className="file-tree-root-actions">
                        <button
                            type="button"
                            className="ghost icon-button file-tree-root-action"
                            onClick={() => openInlineCreate("file")}
                            aria-label={t("canvas.editor.treeNewFile")}
                            title={t("canvas.editor.treeNewFile")}
                        >
                            <FilePlus size={14} aria-hidden />
                        </button>
                        <button
                            type="button"
                            className="ghost icon-button file-tree-root-action"
                            onClick={() => openInlineCreate("folder")}
                            aria-label={t("canvas.editor.treeNewFolder")}
                            title={t("canvas.editor.treeNewFolder")}
                        >
                            <FolderPlus size={14} aria-hidden />
                        </button>
                        <button
                            type="button"
                            className="ghost icon-button file-tree-root-action"
                            onClick={() => setRefreshToken((value) => value + 1)}
                            aria-label={t("canvas.editor.treeRefresh")}
                            title={t("canvas.editor.treeRefresh")}
                        >
                            <RefreshCw size={14} aria-hidden className={isLoading ? "animate-spin" : undefined} />
                        </button>
                        <button
                            type="button"
                            className="ghost icon-button file-tree-root-action"
                            onClick={toggleAllFolders}
                            disabled={!hasFolders}
                            aria-label={
                                allVisibleExpanded
                                    ? t("canvas.editor.treeCollapseAll")
                                    : t("canvas.editor.treeExpandAll")
                            }
                            title={
                                allVisibleExpanded
                                    ? t("canvas.editor.treeCollapseAll")
                                    : t("canvas.editor.treeExpandAll")
                            }
                        >
                            <SquareMinus size={14} aria-hidden />
                        </button>
                    </div>
                </div>
            </div>
            <div
                className="file-tree-list"
                onClick={(event) => {
                    if (event.target !== event.currentTarget) return;
                    setSelectedNodePath("");
                }}
            >
                {isLoading && displayNodes.length === 0 ? (
                    <div className="file-tree-skeleton">
                        {Array.from({ length: 6 }).map((_, index) => (
                            <div
                                className="file-tree-skeleton-row"
                                key={`file-tree-skeleton-${index}`}
                                style={{ width: `${68 + index * 4}%` }}
                            />
                        ))}
                    </div>
                ) : !rootExpanded ? null : (
                    <>
                        {displayNodes.length === 0 ? (
                            <div className="file-tree-lazy-state px-2">{t("canvas.editor.treeEmptyRoot")}</div>
                        ) : (
                            displayNodes.map((node) => renderNode(node, 1))
                        )}
                        {inlineCreate && inlineCreate.parent === ""
                            ? renderInlineNewInput(inlineCreate.type, 1)
                            : null}
                    </>
                )}
            </div>
        </aside>
    );
}
