import type { FileTreeBuildNode, FileTreeNode } from "./file-tree-types";
import {
    SPECIAL_BUILD_ARTIFACT_DIRECTORIES,
    SPECIAL_DEPENDENCY_DIRECTORIES,
    imageExtensions,
} from "./file-tree-constants";

export type DerivedFileTreeEntries = {
    mergedFiles: string[];
    mergedDirectories: string[];
    mergedGitignoredFiles: Set<string>;
    mergedGitignoredDirectories: Set<string>;
    effectiveLazyLoadableDirectories: Set<string>;
};

export type FileTreeNodeViewState = {
    isFolder: boolean;
    isLazyFolder: boolean;
    hasChildren: boolean;
    canExpand: boolean;
    isExpanded: boolean;
    isLazyLoading: boolean;
    isLazyLoaded: boolean;
    lazyLoadError: string | null;
    rowClassName: string;
};

export function resolveFileTreeAbsolutePath(workspacePath: string, relativePath: string) {
    if (!relativePath) return workspacePath.replace(/[\\/]+$/, "");
    if (/^[a-zA-Z]:[\\/]/.test(relativePath) || relativePath.startsWith("/") || relativePath.startsWith("\\\\")) {
        return relativePath;
    }
    const usesWindowsSeparator = workspacePath.includes("\\");
    const separator = usesWindowsSeparator ? "\\" : "/";
    const base = workspacePath.replace(/[\\/]+$/, "");
    const normalizedRelative = usesWindowsSeparator ? relativePath.replaceAll("/", "\\") : relativePath;
    return `${base}${separator}${normalizedRelative}`;
}

export function isSpecialDirectoryPath(path: string) {
    const leaf = path.split("/").filter(Boolean).pop() ?? "";
    if (!leaf) return false;
    return (
        SPECIAL_DEPENDENCY_DIRECTORIES.has(leaf) ||
        SPECIAL_BUILD_ARTIFACT_DIRECTORIES.has(leaf) ||
        leaf.startsWith("cmake-build-")
    );
}

export function deriveFileTreeEntries({
    files,
    directories,
    ignoredFiles = new Set<string>(),
    ignoredDirectories = new Set<string>(),
    lazyFiles = [] as string[],
    lazyDirectories = [] as string[],
    lazyGitignoredFiles = [] as string[],
    lazyGitignoredDirectories = [] as string[],
    lazyLoadableDirectories = new Set<string>(),
    lazyLoadAllDirectories = true,
}: {
    files: string[];
    directories: string[];
    ignoredFiles?: Set<string>;
    ignoredDirectories?: Set<string>;
    lazyFiles?: string[];
    lazyDirectories?: string[];
    lazyGitignoredFiles?: string[];
    lazyGitignoredDirectories?: string[];
    lazyLoadableDirectories?: Set<string>;
    lazyLoadAllDirectories?: boolean;
}): DerivedFileTreeEntries {
    const mergedFiles = new Set<string>(files);
    lazyFiles.forEach((path) => mergedFiles.add(path));

    const mergedDirectories = new Set<string>(directories);
    lazyDirectories.forEach((path) => mergedDirectories.add(path));

    const mergedGitignoredFiles = new Set<string>(ignoredFiles);
    lazyGitignoredFiles.forEach((path) => mergedGitignoredFiles.add(path));

    const mergedGitignoredDirectories = new Set<string>(ignoredDirectories);
    lazyGitignoredDirectories.forEach((path) => mergedGitignoredDirectories.add(path));

    const effectiveLazyLoadableDirectories = new Set<string>();
    mergedDirectories.forEach((path) => {
        if (lazyLoadAllDirectories || isSpecialDirectoryPath(path)) {
            effectiveLazyLoadableDirectories.add(path);
        }
    });
    lazyLoadableDirectories.forEach((path) => effectiveLazyLoadableDirectories.add(path));

    return {
        mergedFiles: Array.from(mergedFiles),
        mergedDirectories: Array.from(mergedDirectories),
        mergedGitignoredFiles,
        mergedGitignoredDirectories,
        effectiveLazyLoadableDirectories,
    };
}

export function toggleFileTreeFolder(expandedFolders: Set<string>, path: string) {
    const next = new Set(expandedFolders);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    return next;
}

/** Expand the parent folder that will host an inline create row (CinyuVerse). */
export function ensureFileTreeParentFolderExpanded(expandedFolders: Set<string>, parentFolder: string) {
    if (!parentFolder) return expandedFolders;
    if (expandedFolders.has(parentFolder)) return expandedFolders;
    const next = new Set(expandedFolders);
    next.add(parentFolder);
    return next;
}

export function getFileTreeExpansionPaths(path: string, nodeType: "file" | "folder"): string[] {
    const normalizedPath = path
        .replace(/\\/g, "/")
        .replace(/^\/+/, "")
        .replace(/\/+$/, "");
    if (!normalizedPath) return [];
    const segments = normalizedPath.split("/").filter(Boolean);
    const expansionDepth = nodeType === "folder" ? segments.length : segments.length - 1;
    if (expansionDepth <= 0) return [];
    const expansionPaths: string[] = [];
    let currentPath = "";
    for (let index = 0; index < expansionDepth; index += 1) {
        currentPath = currentPath ? `${currentPath}/${segments[index]}` : segments[index]!;
        expansionPaths.push(currentPath);
    }
    return expansionPaths;
}

/** Expand ancestor folders so a selected file/folder is visible (CinyuVerse revealInTree). */
export function expandFileTreeFoldersForSelection(
    expandedFolders: Set<string>,
    path: string,
    nodeType: "file" | "folder",
) {
    const expansionPaths = getFileTreeExpansionPaths(path, nodeType);
    if (expansionPaths.length === 0) return expandedFolders;
    let changed = false;
    const next = new Set(expandedFolders);
    for (const expansionPath of expansionPaths) {
        if (next.has(expansionPath)) continue;
        next.add(expansionPath);
        changed = true;
    }
    return changed ? next : expandedFolders;
}

export function parentRelativePath(relativePath: string) {
    const normalized = relativePath.replace(/\\/g, "/").replace(/\/+$/, "");
    const index = normalized.lastIndexOf("/");
    return index >= 0 ? normalized.slice(0, index) : "";
}

export function deriveFileTreeNodeViewState({
    node,
    expandedFolders,
    loadingLazyDirectories,
    loadedLazyDirectories,
    lazyDirectoryLoadErrors,
    selectedNodePath,
}: {
    node: FileTreeNode;
    expandedFolders: Set<string>;
    loadingLazyDirectories: Set<string>;
    loadedLazyDirectories: Set<string>;
    lazyDirectoryLoadErrors: Map<string, string>;
    selectedNodePath: string | null;
}): FileTreeNodeViewState {
    const isFolder = node.type === "folder";
    // CinyuVerse: every folder can expand; empty dirs stay visible via lazy load.
    const isLazyFolder = isFolder && (node.isLazyLoadable ?? true);
    const hasChildren = isFolder && node.children.length > 0;
    const canExpand = isFolder;
    const isExpanded = canExpand && expandedFolders.has(node.path);
    const isLazyLoading = isFolder && loadingLazyDirectories.has(node.path);
    const isLazyLoaded = isFolder && loadedLazyDirectories.has(node.path);
    const lazyLoadError = isFolder ? (lazyDirectoryLoadErrors.get(node.path) ?? null) : null;

    return {
        isFolder,
        isLazyFolder,
        hasChildren,
        canExpand,
        isExpanded,
        isLazyLoading,
        isLazyLoaded,
        lazyLoadError,
        rowClassName: `file-tree-row${isFolder ? " is-folder" : " is-file"}${
            selectedNodePath === node.path ? " is-selected" : ""
        }`,
    };
}

export function buildTree(
    files: string[],
    directories: string[],
    lazyLoadableDirectories: Set<string>,
): { nodes: FileTreeNode[]; folderPaths: Set<string> } {
    const root = new Map<string, FileTreeBuildNode>();
    const addNode = (
        map: Map<string, FileTreeBuildNode>,
        name: string,
        path: string,
        type: "file" | "folder",
        isLazyLoadable = false,
    ) => {
        const existing = map.get(name);
        if (existing) {
            if (type === "folder") existing.type = "folder";
            if (isLazyLoadable) existing.isLazyLoadable = true;
            return existing;
        }
        const node: FileTreeBuildNode = {
            name,
            path,
            type,
            children: new Map(),
            isLazyLoadable,
        };
        map.set(name, node);
        return node;
    };

    const insertPath = (path: string, leafType: "file" | "folder") => {
        const parts = path.split("/").filter(Boolean);
        if (parts.length === 0) return;
        let currentMap = root;
        let currentPath = "";
        parts.forEach((segment, index) => {
            const isLeaf = index === parts.length - 1;
            const nextPath = currentPath ? `${currentPath}/${segment}` : segment;
            const nodeType: "file" | "folder" = isLeaf ? leafType : "folder";
            const node = addNode(
                currentMap,
                segment,
                nextPath,
                nodeType,
                nodeType === "folder" && lazyLoadableDirectories.has(nextPath),
            );
            if (nodeType === "folder") {
                currentMap = node.children;
                currentPath = nextPath;
            }
        });
    };

    directories.forEach((path) => insertPath(path, "folder"));
    files.forEach((path) => insertPath(path, "file"));

    const folderPaths = new Set<string>();

    const sortNodes = (a: FileTreeBuildNode, b: FileTreeBuildNode) => {
        if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
        return a.name.localeCompare(b.name);
    };

    const toArray = (map: Map<string, FileTreeBuildNode>): FileTreeNode[] =>
        Array.from(map.values())
            .sort(sortNodes)
            .map((node) => {
                if (node.type === "folder") {
                    folderPaths.add(node.path);
                    return {
                        name: node.name,
                        path: node.path,
                        type: "folder" as const,
                        children: toArray(node.children),
                        isLazyLoadable: node.isLazyLoadable,
                    };
                }
                return {
                    name: node.name,
                    path: node.path,
                    type: "file" as const,
                    children: [],
                };
            });

    return { nodes: toArray(root), folderPaths };
}

export function isImagePath(path: string) {
    const ext = path.split(".").pop()?.toLowerCase() ?? "";
    return imageExtensions.has(ext);
}

export function resolveWorkspaceRootLabel(workspacePath: string, workspaceName?: string) {
    const fromName = workspaceName?.trim();
    if (fromName) return fromName;
    const normalizedPath = workspacePath.replace(/[\\/]+$/, "");
    const segments = normalizedPath.split(/[\\/]/).filter(Boolean);
    return segments.at(-1) || normalizedPath || "workspace";
}
