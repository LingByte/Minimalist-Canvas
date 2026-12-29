import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent as ReactChangeEvent, DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Sparkles } from "lucide-react";
import { saveAs } from "file-saver";
import { useTranslation } from "react-i18next";

import { requestEdit, requestGeneration, requestImageQuestion } from "@canvas/services/api/image";
import { requestAudioGeneration, storeGeneratedAudio } from "@canvas/services/api/audio";
import { generateCanvasImage, waitForGenerationAsset } from "@canvas/services/api/canvas-image-job";
import { getGenerationAssetByClientId } from "@canvas/services/api/generation-assets";
import { createVideoGenerationTask, pollVideoGenerationTask, storeGeneratedVideo, waitForVideoGenerationTask, type VideoGenerationTask } from "@canvas/services/api/video";
import { defaultConfig, useConfigStore, useEffectiveConfig } from "@canvas/stores/use-config-store";
import { uploadCanvasCloudVersion } from "@canvas/services/canvas-cloud-versions";
import { isObjectStorageConfigured } from "@canvas/lib/object-storage/types";
import { imageToDataUrl, resolveImageUrl, uploadImage } from "@canvas/services/image-storage";
import { uploadMediaFile } from "@canvas/services/file-storage";
import {
    buildCanvasImageAssetConfig,
    buildCanvasVideoAssetConfig,
    isTaskNotExistError,
    syncCanvasImageGenerationAsset,
    syncCanvasVideoGenerationAsset,
} from "@canvas/services/generation-asset-sync";
import { nanoid } from "nanoid";
import { getDataUrlByteSize, readImageMeta } from "@canvas/lib/image-utils";
import { canvasThemes, type CanvasBackgroundMode } from "@canvas/lib/canvas-theme";
import { useConfirmGenerationQuota } from "@canvas/lib/use-confirm-generation-quota";
import { useAssetStore } from "@canvas/stores/use-asset-store";
import { useThemeStore } from "@canvas/stores/use-theme-store";
import { collectImageStorageKeys, getImageBlob } from "@canvas/services/image-storage";
import { collectMediaStorageKeys, getMediaBlob } from "@canvas/services/file-storage";
import { readClipboardImage, readClipboardText } from "@canvas/services/clipboard";
import {
    ensureMinimalistProjectWorkspace,
    isTauri,
    openCanvasWorkspaceFolder,
    syncWorkspaceMedia,
    writeCanvasWorkspace,
} from "@canvas/services/fs-store";
import { compressImageBlob } from "@canvas/lib/image-compress";
import { isEditableShortcutTarget } from "@canvas/lib/keyboard-event";
import { cropDataUrl, rotateFlipDataUrl, splitDataUrl, upscaleDataUrl } from "@canvas/lib/canvas/canvas-image-data";
import { fitNodeSize, imageNodeSizeFromUpload, layoutMultiFilePositions, nodeSizeFromRatio } from "@canvas/lib/canvas/canvas-node-size";
import {
    erchunImageWireParams,
    isContractImageModel,
    isErchunImageModel,
    normalizeContractAspectRatio,
    normalizeContractResolution,
    resolveContractPixelSize,
} from "@canvas/lib/contract-image";
import { App, Button, Drawer, Modal } from "antd";
import { NODE_DEFAULT_SIZE, getNodeSpec } from "@canvas/constant/canvas";
import { ActiveConnectionPath, ConnectionPath } from "@canvas/components/canvas/canvas-connections";
import { CanvasConfigComposer } from "@canvas/components/canvas/canvas-config-composer";
import { CanvasConfigNodePanel } from "@canvas/components/canvas/canvas-config-node-panel";
import { CanvasNodeContextMenu } from "@canvas/components/canvas/canvas-context-menu";
import { CanvasNodeAngleDialog, type CanvasImageAngleParams } from "@canvas/components/canvas/canvas-node-angle-dialog";
import { CanvasNodeCropDialog, type CanvasImageCropRect } from "@canvas/components/canvas/canvas-node-crop-dialog";
import { CloudUploadProgress } from "@canvas/components/canvas/cloud-upload-progress";
import { CanvasNodeMaskEditDialog, type CanvasImageMaskEditPayload } from "@canvas/components/canvas/canvas-node-mask-edit-dialog";
import { CanvasNodeSplitDialog, type CanvasImageSplitParams } from "@canvas/components/canvas/canvas-node-split-dialog";
import { CanvasNodeUpscaleDialog, type CanvasImageUpscaleParams } from "@canvas/components/canvas/canvas-node-upscale-dialog";
import { CanvasNodeFaceMeshDialog } from "@canvas/components/canvas/canvas-node-face-mesh-dialog";
import { CanvasNodePortraitStyleDialog, type CanvasPortraitStyleConfirm } from "@canvas/components/canvas/canvas-node-portrait-style-dialog";
import { CanvasNodeDepthVideoDialog, type CanvasDepthVideoConfirm } from "@canvas/components/canvas/canvas-node-depth-video-dialog";
import { buildNodeGenerationContext, buildNodeGenerationInputs, buildNodeResponseMessages, hydrateNodeGenerationContext, type NodeGenerationInput } from "@canvas/components/canvas/canvas-node-generation";
import { CanvasNodeHoverToolbar, CanvasNodeInfoModal } from "@canvas/components/canvas/canvas-node-hover-toolbar";
import { InfiniteCanvas } from "@canvas/components/canvas/infinite-canvas";
import { Minimap } from "@canvas/components/canvas/canvas-mini-map";
import { CanvasNode } from "@canvas/components/canvas/canvas-node";
import { CanvasNodePromptPanel, type CanvasNodeGenerationMode } from "@canvas/components/canvas/canvas-node-prompt-panel";
import { CanvasToolbar } from "@canvas/components/canvas/canvas-toolbar";
import type { InsertAssetPayload } from "@canvas/components/canvas/asset-picker-modal";
import { CanvasAssetManagerModal } from "@canvas/components/canvas/canvas-asset-manager-modal";
import { CanvasPromptsTab, CanvasSidePanel } from "@canvas/components/canvas/canvas-side-panel";
import { CanvasLocalGenerationLogsTab } from "@canvas/components/canvas/canvas-local-generation-logs-tab";
import { useCanvasSidePanelStore } from "@canvas/stores/use-canvas-side-panel-store";
import { useGenerationLogsBadgeStore } from "@canvas/stores/use-generation-logs-badge-store";
import { CanvasZoomControls } from "@canvas/components/canvas/canvas-zoom-controls";
import { CanvasToolsDrawer } from "@canvas/components/canvas/canvas-tools-drawer";
import { ProjectEditorShell } from "@canvas/components/project/project-editor-shell";
import { useAgentStore } from "@canvas/stores/use-agent-store";
import { useCanvasStore, type CanvasProject } from "@canvas/stores/canvas/use-canvas-store";
import { useProjectWorkspaceModeStore } from "@canvas/stores/use-project-workspace-mode-store";
import { useAgentBridge } from "@canvas/pages/canvas/hooks/use-agent-bridge";
import { usePluginHost } from "@canvas/pages/canvas/hooks/use-plugin-host";
import { useCanvasHost } from "@canvas/integration/canvas-host-context";
import {
    buildNodeMentionReferences,
    pruneRemovedMentionConnections,
    resolveMentionConnectionTarget,
    type CanvasResourceReference,
} from "@canvas/lib/canvas/canvas-resource-references";
import { exportCanvasProjects } from "@canvas/lib/canvas/canvas-export";
import { applyNodeConfigPatch, audioMetadata, buildAudioGenerationMetadata, buildImageGenerationMetadata, createCanvasNode, imageMetadata, videoMetadata } from "@canvas/lib/canvas/canvas-node-factory";
import { normalizeStoryboard } from "@canvas/lib/canvas/canvas-storyboard";
import { buildScriptNodes, type ScriptNodeInput } from "@canvas/lib/canvas/canvas-script-import";
import { findContainingGroupId, findGroupDropTarget, getConnectionTargetAnchor, arrangeCanvasNodes, normalizeConnection, snapNodesIntoGroup, viewportToFitNodes } from "@canvas/lib/canvas/canvas-node-geometry";
import {
    audioExtension,
    buildAngleLabel,
    buildAnglePrompt,
    buildGenerationConfig,
    buildSpawnedResultConnections,
    findRetrySourceNode,
    generationReferenceUrls,
    splitGenerationReferenceUrls,
    getGenerationCount,
    getInputSummary,
    hydrateAssistantImages,
    hydrateCanvasImages,
    imageExtension,
    isAudioFile,
    isGenerationCanceled,
    isRecoverableImageGeneration,
    isRecoverableVideoGeneration,
    resetInterruptedGeneration,
    resolveMetadataReferences,
    sourceNodeReferenceImages,
} from "@canvas/lib/canvas/canvas-generation-helpers";
import { getNodeDefinition, isBuiltinNodeType as isBuiltinType, useNodeRegistryVersion } from "@canvas/lib/canvas/node-registry";
import { registerBuiltinNodes } from "@canvas/components/canvas/nodes/builtin-nodes";
import { CanvasDirectorNodePanel } from "@canvas/components/canvas/director/canvas-director-node-panel";
import { CanvasScriptNodeContent } from "@canvas/components/canvas/canvas-script-node";
import { useCanvasDirector } from "@canvas/pages/canvas/use-canvas-director";
import { migrateDirectorCanvas } from "@canvas/lib/canvas/director/director-node-migration";
import { CanvasRefreshShell } from "@canvas/components/canvas/canvas-refresh-shell";
import { useMinimumReady } from "@canvas/hooks/use-minimum-ready";
import { CanvasTopBar } from "@canvas/components/canvas/canvas-top-bar";
import { ConnectionCreateMenu, NodeCreateMenu, type PendingConnectionCreate } from "@canvas/components/canvas/canvas-create-menus";
import {
    CanvasNodeType,
    type CanvasAssistantImage,
    type CanvasAssistantSession,
    type CanvasConnection,
    type CanvasNodeData,
    type CanvasNodeImage,
    type CanvasNodeMetadata,
    type CanvasNodeTypeId,
    type StoryboardRow,
    type ConnectionHandle,
    type ContextMenuState,
    type Position,
    type SelectionBox,
    type ViewportTransform,
} from "@canvas/types/canvas";
import type { ReferenceImage } from "@canvas/types/image";
import type { ReferenceAudio } from "@canvas/types/media";

const CanvasDirectorWorkbench = lazy(() => import("@canvas/components/canvas/director/canvas-director-workbench").then((module) => ({ default: module.CanvasDirectorWorkbench })));
const AgentPanel = lazy(() => import("@canvas/components/agent/agent-panel").then((module) => ({ default: module.AgentPanel })));

// Register built-in nodes in the shared registry once when the module loads.
registerBuiltinNodes();

type CanvasClipboard = {
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
};

type ConnectionDropTarget = {
    nodeId: string | null;
    isNearNode: boolean;
};

type CanvasHistoryEntry = Pick<CanvasClipboard, "nodes" | "connections"> & {
    chatSessions: CanvasAssistantSession[];
    activeChatId: string | null;
    backgroundMode: CanvasBackgroundMode;
    showImageInfo: boolean;
};

type CanvasGenerationRequest = {
    targetNodeId: string;
    originNodeId: string;
    runningNodeId: string;
    controller: AbortController;
};

const VIDEO_NODE_MAX_WIDTH = 420;
const VIDEO_NODE_MAX_HEIGHT = 420;
// Stable empty reference array prevents `... || []` from invalidating CanvasNode's React.memo on every render.
const EMPTY_REFERENCES: CanvasResourceReference[] = [];
const CONNECTION_HANDLE_HIT_RADIUS = 52;
const CONNECTION_NODE_HIT_PADDING = 32;
const NODE_STATUS_IDLE = "idle" as const;
const NODE_STATUS_LOADING = "loading" as const;
const NODE_STATUS_SUCCESS = "success" as const;
const NODE_STATUS_ERROR = "error" as const;

function videoWaitOptions(
    signal: AbortSignal | undefined,
    onProgress: (progress: number) => void,
    ignoreResultUrls?: string[],
): { signal?: AbortSignal; onProgress: (progress: number) => void; ignoreResultUrls?: string[] } {
    return {
        signal,
        onProgress,
        ...(ignoreResultUrls?.length ? { ignoreResultUrls } : {}),
    };
}

function mergeReferenceUrlLists(...groups: Array<string[] | undefined>) {
    const urls: string[] = [];
    const seen = new Set<string>();
    for (const group of groups) {
        for (const candidate of group || []) {
            const value = candidate?.trim();
            if (!value || /^(image|video|audio):/i.test(value) || value.startsWith("data:") || value.startsWith("blob:")) continue;
            const key = value.toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            urls.push(value);
        }
    }
    return urls;
}

function referenceImageHttpUrls(refs?: Array<{ url?: string; storageKey?: string; dataUrl?: string } | null | undefined>) {
    return mediaRefHttpUrls(refs);
}

function mediaRefHttpUrls(refs?: Array<{ url?: string; storageKey?: string; dataUrl?: string } | null | undefined>) {
    if (!refs?.length) return [];
    return mergeReferenceUrlLists(
        refs.flatMap((item) => {
            if (!item) return [];
            return [item.url, item.storageKey, item.dataUrl].filter((value): value is string => Boolean(value));
        }),
    );
}

function canvasVideoAssetConfigFromAi(
    generationConfig: {
        size?: string;
        videoSeconds?: string;
        vquality?: string;
        videoGenerateAudio?: boolean | string;
        videoWatermark?: boolean | string;
    },
    opts?: { images?: string[]; videos?: string[]; audios?: string[]; taskProvider?: string },
) {
    return buildCanvasVideoAssetConfig({
        size: generationConfig.size,
        seconds: generationConfig.videoSeconds,
        resolution: generationConfig.vquality,
        quality: generationConfig.vquality,
        generateAudio: generationConfig.videoGenerateAudio === true || generationConfig.videoGenerateAudio === "true",
        watermark: generationConfig.videoWatermark === true || generationConfig.videoWatermark === "true",
        images: opts?.images,
        videos: opts?.videos,
        audios: opts?.audios,
        taskProvider: opts?.taskProvider,
    });
}

function canvasImageAssetConfigFromAi(
    generationConfig: { size?: string; quality?: string; background?: string; count?: string; imageResolution?: string; model?: string },
    opts?: { mode?: string; images?: string[]; count?: string | number },
) {
    const modelName = generationConfig.model || "";
    const resolution = normalizeContractResolution(generationConfig.imageResolution);
    const ratio = normalizeContractAspectRatio(generationConfig.size, modelName);
    if (isErchunImageModel(modelName)) {
        const wire = erchunImageWireParams(generationConfig);
        return buildCanvasImageAssetConfig({
            size: wire.size,
            quality: wire.quality,
            mode: opts?.mode,
            count: opts?.count ?? generationConfig.count,
            images: opts?.images,
            resolution,
            ratio,
        });
    }
    const pixelSize = isContractImageModel(modelName)
        ? resolveContractPixelSize(resolution, ratio, modelName)
        : generationConfig.size;
    return buildCanvasImageAssetConfig({
        size: pixelSize,
        quality: isContractImageModel(modelName) ? "auto" : generationConfig.quality,
        background: generationConfig.background,
        mode: opts?.mode,
        count: opts?.count ?? generationConfig.count,
        images: opts?.images,
        resolution: isContractImageModel(modelName) ? resolution : undefined,
        ratio: isContractImageModel(modelName) ? ratio : undefined,
    });
}

export default function CanvasPage() {
    const [mounted, setMounted] = useState(false);

    useEffect(() => {
        setMounted(true);
    }, []);

    if (!mounted) return <CanvasRefreshShell />;

    return <InfiniteCanvasPage />;
}

function InfiniteCanvasPage() {
    const { message } = App.useApp();
    const { t } = useTranslation();
    const confirmGenerationQuota = useConfirmGenerationQuota();
    // Subscribe to the registry version so plugin registration changes rerender the canvas.
    const nodeRegistryVersion = useNodeRegistryVersion((state) => state.version);
    const params = useParams<{ id: string }>();
    const navigate = useNavigate();
    const { embedded, homeHref } = useCanvasHost();
    const projectId = params.id || "";
    const agentPanelOpen = useAgentStore((state) => state.panelOpen);
    const toggleAgentPanel = useAgentStore((state) => state.togglePanel);
    const openAgentPanel = useAgentStore((state) => state.openPanel);
    const setAgentState = useAgentStore((state) => state.setAgentState);
    const workspaceMode = useProjectWorkspaceModeStore((state) => state.mode);
    const bindWorkspaceProject = useProjectWorkspaceModeStore((state) => state.bindProject);
    const setWorkspaceMode = useProjectWorkspaceModeStore((state) => state.setMode);

    useEffect(() => {
        bindWorkspaceProject(projectId);
    }, [bindWorkspaceProject, projectId]);

    useEffect(() => {
        if (workspaceMode !== "editor") return;
        openAgentPanel();
        const width = useAgentStore.getState().width;
        if (width < 440) setAgentState({ width: 480 });
    }, [openAgentPanel, setAgentState, workspaceMode]);
    const containerRef = useRef<HTMLDivElement>(null);
    const imageInputRef = useRef<HTMLInputElement>(null);
    const uploadTargetRef = useRef<{ nodeId?: string; position?: Position } | null>(null);
    const remoteUploadCountRef = useRef(0);
    const remoteUploadHideRef = useRef<(() => void) | null>(null);
    const clipboardRef = useRef<CanvasClipboard | null>(null);
    const historyRef = useRef<{ past: CanvasHistoryEntry[]; future: CanvasHistoryEntry[] }>({ past: [], future: [] });
    const lastHistoryRef = useRef<CanvasHistoryEntry | null>(null);
    const historyCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const viewportSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const documentSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const applyingHistoryRef = useRef(false);
    const historyPausedRef = useRef(false);
    const didInitialCenterRef = useRef(false);
    const rafRef = useRef<number | null>(null);
    const nodeDraggingRef = useRef(false);
    const dragRef = useRef<{
        isDraggingNode: boolean;
        hasMoved: boolean;
        startX: number;
        startY: number;
        initialSelectedNodes: { id: string; x: number; y: number }[];
    }>({
        isDraggingNode: false,
        hasMoved: false,
        startX: 0,
        startY: 0,
        initialSelectedNodes: [],
    });

    const config = useConfigStore((state) => state.config);
    const effectiveConfig = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const addAsset = useAssetStore((state) => state.addAsset);
    const cleanupAssetImages = useAssetStore((state) => state.cleanupImages);
    const hydrated = useCanvasStore((state) => state.hydrated);
    const cloudSynced = useCanvasStore((state) => state.cloudSynced);
    const createProject = useCanvasStore((state) => state.createProject);
    const openProject = useCanvasStore((state) => state.openProject);
    const updateProject = useCanvasStore((state) => state.updateProject);
    const renameProject = useCanvasStore((state) => state.renameProject);
    const currentProject = useCanvasStore((state) => state.projects.find((project) => project.id === projectId));
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const [nodes, setNodes] = useState<CanvasNodeData[]>([]);
    const [connections, setConnections] = useState<CanvasConnection[]>([]);
    const [chatSessions, setChatSessions] = useState<CanvasAssistantSession[]>([]);
    const [activeChatId, setActiveChatId] = useState<string | null>(null);
    const [viewport, setViewport] = useState<ViewportTransform>({ x: 0, y: 0, k: 1 });
    const [canvasTool, setCanvasTool] = useState<"select" | "pan">("pan");
    const [size, setSize] = useState({ width: 1200, height: 720 });
    const [selectedNodeIds, setSelectedNodeIds] = useState<Set<string>>(new Set());
    const [selectedConnectionId, setSelectedConnectionId] = useState<string | null>(null);
    const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
    const [connectingParams, setConnectingParams] = useState<ConnectionHandle | null>(null);
    const [connectionTargetNodeId, setConnectionTargetNodeId] = useState<string | null>(null);
    const [pendingConnectionCreate, setPendingConnectionCreate] = useState<PendingConnectionCreate | null>(null);
    const [mouseWorld, setMouseWorld] = useState<Position>({ x: 0, y: 0 });
    const [selectionBox, setSelectionBox] = useState<SelectionBox | null>(null);
    const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
    const [nodeCreatePosition, setNodeCreatePosition] = useState<Position | null>(null);
    const [runningNodeIds, setRunningNodeIds] = useState<Set<string>>(() => new Set());
    const [directorNodeId, setDirectorNodeId] = useState<string | null>(null);
    const [isMiniMapOpen, setIsMiniMapOpen] = useState(false);
    const [backgroundMode, setBackgroundMode] = useState<CanvasBackgroundMode>("lines");
    const [showImageInfo, setShowImageInfo] = useState(false);
    const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
    const [assetManagerOpen, setAssetManagerOpen] = useState(false);
    const [promptsOpen, setPromptsOpen] = useState(false);
    const [logsOpen, setLogsOpen] = useState(false);
    const requestedTab = useCanvasSidePanelStore((state) => state.requestedTab);
    const openElementsPanel = useCanvasSidePanelStore((state) => state.openPanel);
    const clearRequestedTab = useCanvasSidePanelStore((state) => state.clearRequestedTab);
    const markLogsSeen = useGenerationLogsBadgeStore((state) => state.markSeen);

    useEffect(() => {
        if (!requestedTab) return;
        if (requestedTab === "canvas") openElementsPanel();
        if (requestedTab === "prompts") setPromptsOpen(true);
        if (requestedTab === "logs") {
            markLogsSeen();
            setLogsOpen(true);
        }
        clearRequestedTab();
    }, [clearRequestedTab, markLogsSeen, openElementsPanel, requestedTab]);

    const [projectLoaded, setProjectLoaded] = useState(false);
    /** Keep the enter-canvas shell on screen ~2s so the transition reads, even on fast restores. */
    const canvasReady = useMinimumReady(projectLoaded, 2000, projectId);
    const [manualSaving, setManualSaving] = useState(false);
    const objectStorage = useConfigStore((state) => state.objectStorage);
    const cloudDirty = Boolean(
        currentProject &&
            (!currentProject.cloudSyncedAt || currentProject.updatedAt > currentProject.cloudSyncedAt),
    );
    const [toolbarNodeId, setToolbarNodeId] = useState<string | null>(null);
    const [nodeImageSettingsOpen, setNodeImageSettingsOpen] = useState(false);
    const [dialogNodeId, setDialogNodeId] = useState<string | null>(null);
    const [infoNodeId, setInfoNodeId] = useState<string | null>(null);
    const [toolsDrawerOpen, setToolsDrawerOpen] = useState(false);
    const [cropNodeId, setCropNodeId] = useState<string | null>(null);
    const [cropEditorUrl, setCropEditorUrl] = useState("");
    const [maskEditNodeId, setMaskEditNodeId] = useState<string | null>(null);
    const [splitNodeId, setSplitNodeId] = useState<string | null>(null);
    const [upscaleNodeId, setUpscaleNodeId] = useState<string | null>(null);
    const [faceMeshNodeId, setFaceMeshNodeId] = useState<string | null>(null);
    const [portraitStyleNodeId, setPortraitStyleNodeId] = useState<string | null>(null);
    const [depthVideoNodeId, setDepthVideoNodeId] = useState<string | null>(null);
    const [superResolveNodeId, setSuperResolveNodeId] = useState<string | null>(null);
    const [angleNodeId, setAngleNodeId] = useState<string | null>(null);
    const [previewNodeId, setPreviewNodeId] = useState<string | null>(null);
    const [previewImageId, setPreviewImageId] = useState<string | null>(null);
    const [titleEditing, setTitleEditing] = useState(false);
    const [titleDraft, setTitleDraft] = useState("");
    const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });
    const [expandedImageNodeIds, setExpandedImageNodeIds] = useState<Set<string>>(new Set());
    const [isNodeDragging, setIsNodeDragging] = useState(false);
    const [isNodeResizing, setIsNodeResizing] = useState(false);
    const [dropTargetGroupId, setDropTargetGroupId] = useState<string | null>(null);

    const nodesRef = useRef(nodes);
    const connectionsRef = useRef(connections);
    const selectedNodeIdsRef = useRef(selectedNodeIds);
    const viewportRef = useRef(viewport);
    const focusAnimRef = useRef<number | null>(null);
    const generateNodeRef = useRef<((nodeId: string, mode: CanvasNodeGenerationMode, prompt: string, options?: { skipQuotaConfirm?: boolean }) => Promise<void>) | null>(null);
    const storyboardBusyRef = useRef(false);
    const generatingNodeIdsRef = useRef(new Set<string>());
    const [storyboardBusy, setStoryboardBusy] = useState(false);
    const connectingParamsRef = useRef(connectingParams);
    const connectionTargetNodeIdRef = useRef(connectionTargetNodeId);
    const selectionBoxRef = useRef(selectionBox);
    const pendingConnectionCreateRef = useRef(pendingConnectionCreate);
    const generationRequestsRef = useRef(new Map<string, CanvasGenerationRequest>());
    const resumedVideoTasksRef = useRef(new Set<string>());
    const resumedImageJobsRef = useRef(new Set<string>());

    const createHistoryEntry = useCallback(
        (): CanvasHistoryEntry => ({
            nodes: nodesRef.current,
            connections: connectionsRef.current,
            chatSessions,
            activeChatId,
            backgroundMode,
            showImageInfo,
        }),
        [activeChatId, backgroundMode, chatSessions, showImageInfo],
    );

    const cleanupCanvasFiles = useCallback(
        (extra?: unknown) => {
            cleanupAssetImages({ extra, history: historyRef.current, lastHistory: lastHistoryRef.current });
        },
        [cleanupAssetImages],
    );

    const startGenerationRequest = useCallback((targetNodeId: string, originNodeId: string, runningId = originNodeId, controller = new AbortController()) => {
        const previous = generationRequestsRef.current.get(targetNodeId);
        if (previous?.controller !== controller) previous?.controller.abort();
        generationRequestsRef.current.set(targetNodeId, { targetNodeId, originNodeId, runningNodeId: runningId, controller });
        return controller;
    }, []);

    const finishGenerationRequest = useCallback((targetNodeId: string, controller: AbortController) => {
        const request = generationRequestsRef.current.get(targetNodeId);
        if (request?.controller === controller) generationRequestsRef.current.delete(targetNodeId);
    }, []);

    const markNodeRunning = useCallback((nodeId: string) => {
        setRunningNodeIds((current) => {
            if (current.has(nodeId)) return current;
            const next = new Set(current);
            next.add(nodeId);
            return next;
        });
    }, []);

    const releaseNodeRunningUi = useCallback((nodeId: string) => {
        if (generatingNodeIdsRef.current.has(nodeId) || generationRequestsRef.current.has(nodeId)) return;
        setRunningNodeIds((current) => {
            if (!current.has(nodeId)) return current;
            const next = new Set(current);
            next.delete(nodeId);
            return next;
        });
    }, []);

    const markNodeIdle = useCallback((nodeId: string) => {
        generatingNodeIdsRef.current.delete(nodeId);
        releaseNodeRunningUi(nodeId);
    }, [releaseNodeRunningUi]);

    const tryBeginNodeGeneration = useCallback(
        (nodeId: string) => {
            if (generatingNodeIdsRef.current.has(nodeId) || generationRequestsRef.current.has(nodeId)) {
                return false;
            }
            generatingNodeIdsRef.current.add(nodeId);
            markNodeRunning(nodeId);
            return true;
        },
        [markNodeRunning],
    );

    const applyRemirroredCanvasVideo = useCallback(
        (
            nodeId: string,
            sync: {
                prompt?: string;
                model?: string;
                taskId?: string;
                attemptId?: string;
                excludeUrls?: string[];
                config?: Record<string, unknown>;
            },
        ) =>
            (file: { url: string; storageKey: string; bytes: number; mimeType: string; width?: number; height?: number; durationMs?: number }) => {
                setNodes((prev) =>
                    prev.map((item) => (item.id === nodeId ? { ...item, metadata: { ...item.metadata, ...videoMetadata(file) } } : item)),
                );
                // Only write generation_assets once we have a durable CDN URL.
                void syncCanvasVideoGenerationAsset({
                    clientId: nodeId,
                    prompt: sync.prompt,
                    model: sync.model,
                    taskId: sync.taskId,
                    attemptId: sync.attemptId,
                    url: file.url,
                    storageKey: file.storageKey,
                    mimeType: file.mimeType,
                    width: file.width,
                    height: file.height,
                    bytes: file.bytes,
                    durationMs: file.durationMs,
                    excludeUrls: sync.excludeUrls,
                    config: sync.config,
                });
            },
        [],
    );

    useEffect(() => {
        if (!hydrated || !cloudSynced) return;
        setProjectLoaded(false);
        resumedVideoTasksRef.current.clear();
        resumedImageJobsRef.current.clear();
        const project = openProject(projectId);
        if (!project) {
            navigate("/", { replace: true });
            return;
        }

        const restore = async () => {
            const restoredNodes = await hydrateCanvasImages(resetInterruptedGeneration(project.nodes));
            const migrated = migrateDirectorCanvas(restoredNodes, project.directorScenes || []);
            const restoredSessions = await hydrateAssistantImages(project.chatSessions || []);
            setNodes(migrated.nodes);
            if (migrated.directorScenes !== (project.directorScenes || [])) {
                updateProject(projectId, { directorScenes: migrated.directorScenes });
            }
            setConnections(project.connections);
            setChatSessions(restoredSessions);
            setActiveChatId(project.activeChatId || null);
            setBackgroundMode(project.backgroundMode);
            setShowImageInfo(project.showImageInfo || false);
            setViewport(project.viewport);
            historyRef.current = { past: [], future: [] };
            if (historyCommitTimerRef.current) {
                clearTimeout(historyCommitTimerRef.current);
                historyCommitTimerRef.current = null;
            }
            lastHistoryRef.current = {
                nodes: restoredNodes,
                connections: project.connections,
                chatSessions: restoredSessions,
                activeChatId: project.activeChatId || null,
                backgroundMode: project.backgroundMode,
                showImageInfo: project.showImageInfo || false,
            };
            setHistoryState({ canUndo: false, canRedo: false });
            setProjectLoaded(true);
        };
        void restore();
    }, [cloudSynced, hydrated, navigate, openProject, projectId]);

    useEffect(() => {
        if (!projectLoaded || applyingHistoryRef.current || historyPausedRef.current) return;
        const next = createHistoryEntry();
        const previous = lastHistoryRef.current;
        if (
            previous?.nodes === next.nodes &&
            previous.connections === next.connections &&
            previous.chatSessions === next.chatSessions &&
            previous.activeChatId === next.activeChatId &&
            previous.backgroundMode === next.backgroundMode &&
            previous.showImageInfo === next.showImageInfo
        )
            return;

        if (historyCommitTimerRef.current) clearTimeout(historyCommitTimerRef.current);
        historyCommitTimerRef.current = setTimeout(() => {
            const current = createHistoryEntry();
            const last = lastHistoryRef.current;
            if (!last) return;
            historyRef.current.past = [...historyRef.current.past.slice(-49), last];
            historyRef.current.future = [];
            setHistoryState({ canUndo: true, canRedo: false });
            lastHistoryRef.current = current;
            historyCommitTimerRef.current = null;
        }, 180);

        return () => {
            if (historyCommitTimerRef.current) {
                clearTimeout(historyCommitTimerRef.current);
                historyCommitTimerRef.current = null;
            }
        };
    }, [activeChatId, backgroundMode, chatSessions, connections, createHistoryEntry, nodes, projectLoaded, showImageInfo]);

    useEffect(() => {
        if (!projectLoaded || historyPausedRef.current) return;
        if (documentSaveTimerRef.current) clearTimeout(documentSaveTimerRef.current);
        documentSaveTimerRef.current = setTimeout(() => {
            updateProject(projectId, {
                nodes: nodesRef.current,
                connections: connectionsRef.current,
                chatSessions,
                activeChatId,
                backgroundMode,
                showImageInfo,
            });
            documentSaveTimerRef.current = null;
        }, 400);
        return () => {
            if (documentSaveTimerRef.current) {
                clearTimeout(documentSaveTimerRef.current);
                documentSaveTimerRef.current = null;
            }
        };
    }, [activeChatId, backgroundMode, chatSessions, connections, nodes, projectId, projectLoaded, showImageInfo, updateProject]);

    useEffect(() => {
        if (!projectLoaded || !isTauri()) return;
        const timer = window.setTimeout(() => {
            const snapshot = {
                projectId,
                title: currentProject?.title || "",
                nodes: nodesRef.current,
                connections: connectionsRef.current,
                selectedNodeIds: Array.from(selectedNodeIdsRef.current),
                viewport: viewportRef.current,
                updatedAt: new Date().toISOString(),
            };
            void (async () => {
                await writeCanvasWorkspace(projectId, snapshot.title, snapshot);
                const keys = new Set([...collectImageStorageKeys(nodesRef.current), ...collectMediaStorageKeys(nodesRef.current)]);
                await syncWorkspaceMedia(
                    projectId,
                    [...keys].map((key) => ({
                        key,
                        load: () => (key.startsWith("image:") ? getImageBlob(key) : getMediaBlob(key)),
                    })),
                );
            })().catch(() => undefined);
        }, 1500);
        return () => window.clearTimeout(timer);
    }, [nodes, connections, viewport, projectId, projectLoaded, currentProject?.title]);

    useEffect(() => {
        if (!dialogNodeId) setNodeImageSettingsOpen(false);
    }, [dialogNodeId]);

    useEffect(() => {
        if (!projectLoaded) return;
        if (viewportSaveTimerRef.current) clearTimeout(viewportSaveTimerRef.current);
        viewportSaveTimerRef.current = setTimeout(() => {
            updateProject(projectId, { viewport: viewportRef.current });
            viewportSaveTimerRef.current = null;
        }, 500);
        return () => {
            if (viewportSaveTimerRef.current) clearTimeout(viewportSaveTimerRef.current);
        };
    }, [projectId, projectLoaded, updateProject, viewport]);

    useLayoutEffect(() => {
        nodesRef.current = nodes;
        connectionsRef.current = connections;
        selectedNodeIdsRef.current = selectedNodeIds;
        viewportRef.current = viewport;
        connectingParamsRef.current = connectingParams;
        connectionTargetNodeIdRef.current = connectionTargetNodeId;
        pendingConnectionCreateRef.current = pendingConnectionCreate;
    }, [nodes, connections, selectedNodeIds, viewport, connectingParams, connectionTargetNodeId, pendingConnectionCreate]);

    useLayoutEffect(() => {
        selectionBoxRef.current = selectionBox;
    }, [selectionBox]);

    useEffect(() => {
        const el = containerRef.current;
        if (!el) return;

        const updateSize = () => {
            const rect = el.getBoundingClientRect();
            setSize({ width: rect.width, height: rect.height });
            if (!didInitialCenterRef.current) {
                didInitialCenterRef.current = true;
                setViewport({ x: rect.width / 2, y: rect.height / 2, k: 1 });
            }
        };

        updateSize();
        const resizeObserver = new ResizeObserver(updateSize);
        resizeObserver.observe(el);
        return () => resizeObserver.disconnect();
    }, []);

    const screenToCanvas = useCallback((clientX: number, clientY: number) => {
        const rect = containerRef.current?.getBoundingClientRect();
        const currentViewport = viewportRef.current;
        const localX = clientX - (rect?.left || 0);
        const localY = clientY - (rect?.top || 0);

        return {
            x: (localX - currentViewport.x) / currentViewport.k,
            y: (localY - currentViewport.y) / currentViewport.k,
        };
    }, []);

    const getCanvasCenter = useCallback(() => {
        const rect = containerRef.current?.getBoundingClientRect();
        return screenToCanvas((rect?.left || 0) + (rect?.width || size.width) / 2, (rect?.top || 0) + (rect?.height || size.height) / 2);
    }, [screenToCanvas, size.height, size.width]);

    const setConnecting = useCallback((next: ConnectionHandle | null) => {
        connectingParamsRef.current = next;
        setConnectingParams(next);
        if (!next) {
            connectionTargetNodeIdRef.current = null;
            setConnectionTargetNodeId(null);
        }
    }, []);

    const keepNodeToolbar = useCallback(
        (nodeId: string) => {
            if (nodeDraggingRef.current || nodeImageSettingsOpen || !selectedNodeIdsRef.current.has(nodeId)) return;
            setToolbarNodeId(nodeId);
        },
        [nodeImageSettingsOpen],
    );

    const hideNodeToolbar = useCallback(() => {}, []);

    const connectNodes = useCallback(
        (current: ConnectionHandle, targetNodeId: string) => {
            if (current.nodeId === targetNodeId) return;

            const connection = normalizeConnection(current.nodeId, targetNodeId, nodesRef.current, current.handleType);
            if (!connection) {
                message.warning(t("canvas.projectPage.configConnection"));
                return;
            }
            const { fromNodeId, toNodeId } = connection;
            const exists = connectionsRef.current.some((conn) => conn.fromNodeId === fromNodeId && conn.toNodeId === toNodeId);
            if (!exists) {
                setConnections((prev) => [...prev, { id: `conn-${Date.now()}`, fromNodeId, toNodeId }]);
            }
            setContextMenu(null);
        },
        [message, t],
    );

    /** @ pick from the prompt panel: wire asset → consumer so generation can attach the media. */
    const connectMentionReference = useCallback(
        (consumerNodeId: string, resourceNodeId: string) => {
            if (!consumerNodeId || !resourceNodeId || consumerNodeId === resourceNodeId) return;
            const nodesSnapshot = nodesRef.current;
            const targetId = resolveMentionConnectionTarget(consumerNodeId, nodesSnapshot, connectionsRef.current);
            const connection = normalizeConnection(resourceNodeId, targetId, nodesSnapshot, "source");
            if (!connection) {
                message.warning(t("canvas.projectPage.configConnection"));
                return;
            }
            const { fromNodeId, toNodeId } = connection;
            if (connectionsRef.current.some((conn) => conn.fromNodeId === fromNodeId && conn.toNodeId === toNodeId)) return;
            setConnections((prev) => [...prev, { id: `conn-${Date.now()}`, fromNodeId, toNodeId }]);
        },
        [message, t],
    );

    const createConnectedNode = useCallback(
        (type: CanvasNodeType.Image | CanvasNodeType.Text | CanvasNodeType.Config | CanvasNodeType.Video | CanvasNodeType.Audio, pending: PendingConnectionCreate) => {
            const metadata = type === CanvasNodeType.Config ? { model: effectiveConfig.imageModel || effectiveConfig.model, size: effectiveConfig.size, count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count) } : undefined;
            const newNode = createCanvasNode(type, pending.position, metadata);
            const connection = normalizeConnection(pending.connection.nodeId, newNode.id, [...nodesRef.current, newNode], pending.connection.handleType);
            if (!connection) {
                message.warning(t("canvas.projectPage.configConnection"));
                return;
            }
            setNodes((prev) => [...prev, newNode]);
            setConnections((prev) => [...prev, { id: nanoid(), ...connection }]);
            setSelectedNodeIds(new Set([newNode.id]));
            setSelectedConnectionId(null);
            if (type !== CanvasNodeType.Text && type !== CanvasNodeType.Audio) setDialogNodeId(newNode.id);
            setPendingConnectionCreate(null);
            setConnecting(null);
        },
        [effectiveConfig.canvasImageCount, effectiveConfig.count, effectiveConfig.imageModel, effectiveConfig.model, effectiveConfig.size, message, setConnecting, t],
    );

    const cancelPendingConnectionCreate = useCallback(() => {
        setPendingConnectionCreate(null);
        setConnecting(null);
    }, [setConnecting]);

    const getConnectionDropTarget = useCallback(
        (clientX: number, clientY: number, current: ConnectionHandle): ConnectionDropTarget => {
            const world = screenToCanvas(clientX, clientY);
            const scale = Math.max(viewportRef.current.k, 0.05);
            const padding = CONNECTION_NODE_HIT_PADDING / scale;
            const handleRadius = CONNECTION_HANDLE_HIT_RADIUS / scale;
            let isNearNode = false;
            let bestNodeId: string | null = null;
            let bestPriority = Number.POSITIVE_INFINITY;

            [...nodesRef.current]
                .reverse()
                .forEach((node) => {
                    const anchor = getConnectionTargetAnchor(node, current);
                    const dx = world.x - anchor.x;
                    const dy = world.y - anchor.y;
                    const hitsHandle = dx * dx + dy * dy <= handleRadius * handleRadius;
                    const hitsInside = world.x >= node.position.x && world.x <= node.position.x + node.width && world.y >= node.position.y && world.y <= node.position.y + node.height;
                    const hitsExpanded = world.x >= node.position.x - padding && world.x <= node.position.x + node.width + padding && world.y >= node.position.y - padding && world.y <= node.position.y + node.height + padding;

                    if (!hitsHandle && !hitsInside && !hitsExpanded) return;
                    isNearNode = true;
                    if (node.id === current.nodeId || !normalizeConnection(current.nodeId, node.id, nodesRef.current, current.handleType)) return;

                    const priority = hitsInside ? 0 : hitsHandle ? 1 : 2;
                    if (priority < bestPriority) {
                        bestNodeId = node.id;
                        bestPriority = priority;
                    }
                });

            return { nodeId: bestNodeId, isNearNode };
        },
        [screenToCanvas],
    );

    const visibleNodes = useMemo(() => {
        const padding = 280;
        const rect = containerRef.current?.getBoundingClientRect();
        const width = rect?.width || size.width;
        const height = rect?.height || size.height;
        const viewLeft = -viewport.x / viewport.k - padding;
        const viewTop = -viewport.y / viewport.k - padding;
        const viewRight = viewLeft + width / viewport.k + padding * 2;
        const viewBottom = viewTop + height / viewport.k + padding * 2;

        return nodes.filter((node) => node.position.x + node.width > viewLeft && node.position.x < viewRight && node.position.y + node.height > viewTop && node.position.y < viewBottom);
    }, [nodes, size.height, size.width, viewport.k, viewport.x, viewport.y]);

    const nodeById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
    // The toolbar follows a single selected node selected by click, creation, marquee, or keyboard.
    // It stays hidden for multi-selection and while isNodeDragging is true.
    const singleSelectedNodeId = selectedNodeIds.size === 1 ? Array.from(selectedNodeIds)[0] : null;
    const toolbarNode = (toolbarNodeId ? nodeById.get(toolbarNodeId) || null : null) || (singleSelectedNodeId ? nodeById.get(singleSelectedNodeId) || null : null);
    const infoNode = infoNodeId ? nodeById.get(infoNodeId) || null : null;
    const cropNode = cropNodeId ? nodeById.get(cropNodeId) || null : null;
    const cropNodeHasImage = Boolean(cropNode?.metadata?.content || cropNode?.metadata?.storageKey);
    const maskEditNode = maskEditNodeId ? nodeById.get(maskEditNodeId) || null : null;
    const splitNode = splitNodeId ? nodeById.get(splitNodeId) || null : null;
    const upscaleNode = upscaleNodeId ? nodeById.get(upscaleNodeId) || null : null;
    const faceMeshNode = faceMeshNodeId ? nodeById.get(faceMeshNodeId) || null : null;
    const portraitStyleNode = portraitStyleNodeId ? nodeById.get(portraitStyleNodeId) || null : null;
    const depthVideoNode = depthVideoNodeId ? nodeById.get(depthVideoNodeId) || null : null;
    const superResolveNode = superResolveNodeId ? nodeById.get(superResolveNodeId) || null : null;
    const angleNode = angleNodeId ? nodeById.get(angleNodeId) || null : null;
    const previewNode = previewNodeId ? nodeById.get(previewNodeId) || null : null;
    const previewContent = previewImageId ? previewNode?.metadata?.images?.find((image) => image.id === previewImageId)?.content : previewNode?.metadata?.content;
    const hasMultipleSelectedNodes = selectedNodeIds.size > 1;
    const activeNodeId = hasMultipleSelectedNodes ? null : hoveredNodeId || (selectedNodeIds.size === 1 ? Array.from(selectedNodeIds)[0] : null);
    const groupChildCountById = useMemo(() => {
        const map = new Map<string, number>();
        nodes.forEach((node) => {
            const groupId = node.metadata?.groupId;
            if (groupId) map.set(groupId, (map.get(groupId) || 0) + 1);
        });
        return map;
    }, [nodes]);
    const relatedHighlight = useMemo(() => {
        const nodeIds = new Set<string>();
        const connectionIds = new Set<string>();

        if (!activeNodeId) return { nodeIds, connectionIds };

        nodeIds.add(activeNodeId);
        connections.forEach((connection) => {
            if (connection.fromNodeId !== activeNodeId && connection.toNodeId !== activeNodeId) return;
            connectionIds.add(connection.id);
            nodeIds.add(connection.fromNodeId);
            nodeIds.add(connection.toNodeId);
        });

        return { nodeIds, connectionIds };
    }, [activeNodeId, connections]);

    const configInputsById = useMemo(() => {
        const map = new Map<string, NodeGenerationInput[]>();
        nodes.forEach((node) => {
            if (node.type !== CanvasNodeType.Config) return;
            map.set(node.id, buildNodeGenerationInputs(node.id, nodes, connections));
        });
        return map;
    }, [connections, nodes]);
    const mentionReferencesByNodeId = useMemo(() => {
        const map = new Map<string, ReturnType<typeof buildNodeMentionReferences>>();
        const needsMentions = (node: CanvasNodeData) =>
            node.type === CanvasNodeType.Text ||
            node.type === CanvasNodeType.Config ||
            node.id === dialogNodeId ||
            selectedNodeIds.has(node.id);
        nodes.forEach((node) => {
            if (!needsMentions(node)) return;
            map.set(node.id, buildNodeMentionReferences(node, nodes, connections));
        });
        return map;
    }, [connections, dialogNodeId, nodes, selectedNodeIds]);

    useEffect(() => {
        if (!cropNodeHasImage || !cropNode) {
            setCropEditorUrl("");
            return;
        }
        let alive = true;
        void resolveImageUrl(cropNode.metadata?.storageKey, cropNode.metadata?.content || "").then((url) => {
            if (alive) setCropEditorUrl(url);
        });
        return () => {
            alive = false;
        };
    }, [cropNode, cropNodeHasImage, cropNode?.metadata?.content, cropNode?.metadata?.storageKey]);

    const { applyAgentOps } = useAgentBridge({
        projectId,
        title: currentProject?.title,
        nodes,
        connections,
        selectedNodeIds,
        viewport,
        nodesRef,
        connectionsRef,
        selectedNodeIdsRef,
        viewportRef,
        generateNodeRef,
        setNodes,
        setConnections,
        setSelectedNodeIds,
        setSelectedConnectionId,
        setViewport,
        setContextMenu,
    });

    const { pluginHost, renderPluginPanel, buildNodeToolbarItems } = usePluginHost({
        effectiveConfig,
        isAiConfigReady,
        openConfigDialog,
        theme,
        nodesRef,
        connectionsRef,
        viewportRef,
        setNodes,
        setDialogNodeId,
        applyAgentOps,
    });
    const { applyDirectorOutput, captureDirectorCover, createDirectorShot, openDirectorWorkbench, saveDirectorScene, shouldCaptureCover } = useCanvasDirector({
        projectId,
        directorNodeId,
        directorScenes: currentProject?.directorScenes || [],
        nodesRef,
        connectionsRef,
        getCanvasCenter,
        setNodes,
        setConnections,
        setSelectedNodeIds,
        setSelectedConnectionId,
        setDirectorNodeId,
        updateProject,
    });
    const directorScene = currentProject?.directorScenes?.find((scene) => {
        const node = nodes.find((item) => item.id === directorNodeId);
        return scene.id === node?.metadata?.directorSceneId;
    }) || null;
    const createNode = useCallback(
        (type: CanvasNodeTypeId, position?: Position) => {
            const targetPosition = position || getCanvasCenter();
            if (type === CanvasNodeType.Director) {
                createDirectorShot(targetPosition);
                return;
            }
            const configMetadata =
                type === CanvasNodeType.Config
                    ? {
                          model: effectiveConfig.imageModel || effectiveConfig.model,
                          size: effectiveConfig.size,
                          count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count),
                      }
                    : undefined;
            const newNode = createCanvasNode(type, targetPosition, configMetadata);

            setNodes((prev) => [...prev, newNode]);
            setSelectedNodeIds(new Set([newNode.id]));
            setSelectedConnectionId(null);
            const definition = getNodeDefinition(type);
            // Display-only plugin nodes with hidePanel do not open a panel; custom Panels require autoOpenPanel on creation.
            // Plugin nodes declaring useBuiltinPanel open the built-in generation panel on creation, like image nodes.
            // Built-in image, video, and config nodes retain their existing open-on-create behavior.
            const wantsPanel = definition?.hidePanel
                ? false
                : definition?.Panel
                  ? Boolean(definition.autoOpenPanel)
                  : definition?.useBuiltinPanel
                    ? true
                    : isBuiltinType(type) && type !== CanvasNodeType.Text && type !== CanvasNodeType.Audio && type !== CanvasNodeType.Group && type !== CanvasNodeType.Script;
            if (wantsPanel) setDialogNodeId(newNode.id);
        },
        [createDirectorShot, effectiveConfig.canvasImageCount, effectiveConfig.count, effectiveConfig.imageModel, effectiveConfig.model, effectiveConfig.size, getCanvasCenter],
    );

    const deleteNodes = useCallback(
        (ids: Set<string>) => {
            if (!ids.size) return;
            const allIds = new Set(ids);
            setNodes((prev) => {
                const next = prev.filter((node) => !allIds.has(node.id));
                return next.map((node) => {
                    const groupId = node.metadata?.groupId;
                    if (groupId && allIds.has(groupId)) return { ...node, metadata: { ...node.metadata, groupId: undefined } };
                    return node;
                });
            });
            setConnections((prev) => prev.filter((conn) => !allIds.has(conn.fromNodeId) && !allIds.has(conn.toNodeId)));
            setSelectedNodeIds(new Set());
            setSelectedConnectionId(null);
            setHoveredNodeId((current) => (current && allIds.has(current) ? null : current));
            setToolbarNodeId((current) => (current && allIds.has(current) ? null : current));
            setDialogNodeId((current) => (current && allIds.has(current) ? null : current));
            setInfoNodeId((current) => (current && allIds.has(current) ? null : current));
            setCropNodeId((current) => (current && allIds.has(current) ? null : current));
            setMaskEditNodeId((current) => (current && allIds.has(current) ? null : current));
            setAngleNodeId((current) => (current && allIds.has(current) ? null : current));
            setPreviewNodeId((current) => (current && allIds.has(current) ? null : current));
            setRunningNodeIds((current) => {
                const next = new Set([...current].filter((nodeId) => !allIds.has(nodeId)));
                return next.size === current.size ? current : next;
            });
            for (const nodeId of allIds) {
                const request = generationRequestsRef.current.get(nodeId);
                request?.controller.abort();
                generationRequestsRef.current.delete(nodeId);
                generatingNodeIdsRef.current.delete(nodeId);
            }
            setExpandedImageNodeIds((current) => new Set([...current].filter((nodeId) => !allIds.has(nodeId))));
            setContextMenu((current) => (current?.type === "node" && allIds.has(current.nodeId) ? null : current));
            cleanupCanvasFiles({ projectId, nodes: nodesRef.current.filter((node) => !allIds.has(node.id)), chatSessions });
        },
        [chatSessions, cleanupCanvasFiles, projectId],
    );

    const deleteConnection = useCallback((connectionId: string) => {
        setConnections((prev) => prev.filter((conn) => conn.id !== connectionId));
        setSelectedConnectionId((current) => (current === connectionId ? null : current));
        setContextMenu((current) => (current?.type === "connection" && current.connectionId === connectionId ? null : current));
    }, []);

    const deselectCanvas = useCallback(() => {
        cancelPendingConnectionCreate();
        setSelectedNodeIds(new Set());
        setSelectedConnectionId(null);
        setContextMenu(null);
        setSelectionBox(null);
        setHoveredNodeId(null);
        setToolbarNodeId(null);
        setDialogNodeId(null);
    }, [cancelPendingConnectionCreate]);

    const clearCanvas = useCallback(() => {
        setNodes([]);
        setConnections([]);
        setInfoNodeId(null);
        setCropNodeId(null);
        setMaskEditNodeId(null);
        setAngleNodeId(null);
        setPreviewNodeId(null);
        setRunningNodeIds(new Set());
        for (const request of generationRequestsRef.current.values()) request.controller.abort();
        generationRequestsRef.current.clear();
        generatingNodeIdsRef.current.clear();
        deselectCanvas();
        setClearConfirmOpen(false);
        cleanupCanvasFiles({ projectId, nodes: [], chatSessions: [] });
    }, [cleanupCanvasFiles, deselectCanvas, projectId]);

    const duplicateNode = useCallback((nodeId: string) => {
        const source = nodesRef.current.find((node) => node.id === nodeId);
        if (!source) return;

        const id = `${source.type}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const next: CanvasNodeData = {
            ...source,
            id,
            title: `${source.title} Copy`,
            position: { x: source.position.x + 36, y: source.position.y + 36 },
            metadata: source.metadata ? { ...source.metadata } : undefined,
        };

        // Reattach the same upstream inputs to the copy (incoming edges only).
        const incoming = connectionsRef.current
            .filter((connection) => connection.toNodeId === nodeId)
            .map((connection) => ({
                id: nanoid(),
                fromNodeId: connection.fromNodeId,
                toNodeId: id,
            }));

        setNodes((prev) => [...prev, next]);
        if (incoming.length) setConnections((prev) => [...prev, ...incoming]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        if (next.type !== CanvasNodeType.Group) setDialogNodeId(id);
    }, []);

    const copySelectedNodes = useCallback(() => {
        const selectedIds = selectedNodeIdsRef.current;
        if (!selectedIds.size) return;

        const copiedNodes = nodesRef.current
            .filter((node) => selectedIds.has(node.id))
            .map((node) => ({
                ...node,
                position: { ...node.position },
                metadata: node.metadata ? { ...node.metadata } : undefined,
            }));

        if (!copiedNodes.length) return;

        // Keep edges that feed into the selection (including from nodes outside the selection).
        clipboardRef.current = {
            nodes: copiedNodes,
            connections: connectionsRef.current
                .filter((connection) => selectedIds.has(connection.toNodeId))
                .map((connection) => ({ ...connection })),
        };
    }, []);

    const pasteCopiedNodes = useCallback(() => {
        const clipboard = clipboardRef.current;
        if (!clipboard?.nodes.length) return false;

        const center = getCanvasCenter();
        const bounds = clipboard.nodes.reduce(
            (acc, node) => ({
                left: Math.min(acc.left, node.position.x),
                top: Math.min(acc.top, node.position.y),
                right: Math.max(acc.right, node.position.x + node.width),
                bottom: Math.max(acc.bottom, node.position.y + node.height),
            }),
            { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
        );
        const dx = center.x - (bounds.left + bounds.right) / 2;
        const dy = center.y - (bounds.top + bounds.bottom) / 2;
        const idMap = new Map<string, string>();
        const nextNodes = clipboard.nodes.map((node, index) => {
            const id = `${node.type}-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`;
            idMap.set(node.id, id);
            return {
                ...node,
                id,
                title: node.title.endsWith(" Copy") ? node.title : `${node.title} Copy`,
                position: {
                    x: node.position.x + dx,
                    y: node.position.y + dy,
                },
                metadata: node.metadata ? { ...node.metadata } : undefined,
            };
        });

        const pastedNodes = nextNodes.map((node) => {
            const groupId = node.metadata?.groupId;
            if (!groupId) return node;
            return { ...node, metadata: { ...node.metadata, groupId: idMap.get(groupId) } };
        });

        const nextConnections = clipboard.connections.flatMap((connection) => {
            const toNodeId = idMap.get(connection.toNodeId);
            if (!toNodeId) return [];
            // Upstream may be outside the paste set — keep pointing at the original source node.
            const fromNodeId = idMap.get(connection.fromNodeId) || connection.fromNodeId;
            if (fromNodeId === toNodeId) return [];
            const exists = connectionsRef.current.some((conn) => conn.fromNodeId === fromNodeId && conn.toNodeId === toNodeId);
            if (exists) return [];
            return [{ id: nanoid(), fromNodeId, toNodeId }];
        });

        setNodes((prev) => [...prev, ...pastedNodes]);
        if (nextConnections.length) setConnections((prev) => [...prev, ...nextConnections]);
        setSelectedNodeIds(new Set(pastedNodes.map((node) => node.id)));
        setSelectedConnectionId(null);
        setContextMenu(null);
        setDialogNodeId(pastedNodes[0]?.type === CanvasNodeType.Group ? null : pastedNodes[0]?.id || null);
        return true;
    }, [getCanvasCenter]);

    const resetViewport = useCallback(() => {
        setViewport({ x: size.width / 2, y: size.height / 2, k: 1 });
        setContextMenu(null);
    }, [size.height, size.width]);

    const arrangeNodes = useCallback(() => {
        const current = nodesRef.current;
        if (!current.length) return;
        const next = arrangeCanvasNodes(current, connectionsRef.current);
        setNodes(next);
        setViewport(viewportToFitNodes(next, size));
        setSelectedConnectionId(null);
        setContextMenu(null);
    }, [size]);

    const focusNode = useCallback(
        (nodeId: string) => {
            const node = nodesRef.current.find((item) => item.id === nodeId);
            if (!node) return;
            const worldX = node.position.x + node.width / 2;
            const worldY = node.position.y + node.height / 2;
            const k = Math.min(Math.max(Math.min((size.width * 0.6) / node.width, (size.height * 0.6) / node.height), 0.05), 1);
            const target = { x: size.width / 2 - worldX * k, y: size.height / 2 - worldY * k, k };
            setSelectedNodeIds(new Set([nodeId]));
            setSelectedConnectionId(null);
            setContextMenu(null);

            if (focusAnimRef.current) cancelAnimationFrame(focusAnimRef.current);
            const start = { ...viewportRef.current };
            const duration = 450;
            const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
            let startTime: number | null = null;
            const step = (now: number) => {
                if (startTime === null) startTime = now;
                const progress = Math.min((now - startTime) / duration, 1);
                const t = easeOutCubic(progress);
                setViewport({ x: start.x + (target.x - start.x) * t, y: start.y + (target.y - start.y) * t, k: start.k + (target.k - start.k) * t });
                focusAnimRef.current = progress < 1 ? requestAnimationFrame(step) : null;
            };
            focusAnimRef.current = requestAnimationFrame(step);
        },
        [size.height, size.width],
    );

    useEffect(() => () => void (focusAnimRef.current && cancelAnimationFrame(focusAnimRef.current)), []);

    const setZoomScale = useCallback(
        (scale: number) => {
            const nextScale = Math.min(Math.max(scale, 0.05), 8);
            setViewport((prev) => ({
                x: size.width / 2 - ((size.width / 2 - prev.x) / prev.k) * nextScale,
                y: size.height / 2 - ((size.height / 2 - prev.y) / prev.k) * nextScale,
                k: nextScale,
            }));
            setContextMenu(null);
        },
        [size.height, size.width],
    );

    const applyHistory = useCallback((entry: CanvasHistoryEntry) => {
        if (historyCommitTimerRef.current) {
            clearTimeout(historyCommitTimerRef.current);
            historyCommitTimerRef.current = null;
        }
        applyingHistoryRef.current = true;
        setNodes(entry.nodes);
        setConnections(entry.connections);
        setChatSessions(entry.chatSessions);
        setActiveChatId(entry.activeChatId);
        setBackgroundMode(entry.backgroundMode);
        setShowImageInfo(entry.showImageInfo);
        setSelectedNodeIds(new Set());
        setSelectedConnectionId(null);
        setContextMenu(null);
        setTimeout(() => {
            lastHistoryRef.current = entry;
            applyingHistoryRef.current = false;
            setHistoryState({ canUndo: historyRef.current.past.length > 0, canRedo: historyRef.current.future.length > 0 });
        });
    }, []);

    const undoCanvas = useCallback(() => {
        const previous = historyRef.current.past.pop();
        const current = lastHistoryRef.current;
        if (!previous || !current) return;
        historyRef.current.future.push(current);
        applyHistory(previous);
    }, [applyHistory]);

    const redoCanvas = useCallback(() => {
        const next = historyRef.current.future.pop();
        const current = lastHistoryRef.current;
        if (!next || !current) return;
        historyRef.current.past.push(current);
        applyHistory(next);
    }, [applyHistory]);

    const createAndOpenProject = useCallback(() => {
        const title = t("canvas.defaultTitle", { count: useCanvasStore.getState().projects.length + 1 });
        const kind = useCanvasStore.getState().projects.find((item) => item.id === projectId)?.kind || "novel";
        const id = createProject(title, { kind });
        if (isTauri()) {
            void ensureMinimalistProjectWorkspace(id, title, kind).catch((error) => {
                console.warn("[project] workspace scaffold failed", error);
            });
        }
        navigate(`/canvas/${id}`);
    }, [createProject, navigate, projectId, t]);

    const deleteCurrentProject = useCallback(async () => {
        try {
            cleanupAssetImages();
            navigate("/canvas");
        } catch (error) {
            console.error(error);
            message.error(t("canvas.project.deleteFailed"));
        }
    }, [cleanupAssetImages, message, navigate, projectId, t]);

    const openCanvasFolder = useCallback(async () => {
        try {
            await openCanvasWorkspaceFolder(projectId);
        } catch (error) {
            console.error(error);
            message.error(t("canvas.openFolderFailed"));
        }
    }, [message, projectId, t]);

    const saveCurrentProject = useCallback(async () => {
        if (manualSaving) return;
        if (!isObjectStorageConfigured(objectStorage)) {
            message.warning(t("canvas.cloudVersion.configureFirst"));
            openConfigDialog(false, "object-storage");
            return;
        }
        setManualSaving(true);
        try {
            const result = await uploadCanvasCloudVersion(projectId);
            message.success(result.archived ? t("canvas.cloudVersion.archived") : t("canvas.saveSuccess"));
        } catch (error) {
            console.error(error);
            message.error(error instanceof Error ? error.message : t("canvas.saveFailed"));
        } finally {
            setManualSaving(false);
        }
    }, [manualSaving, message, objectStorage, openConfigDialog, projectId, t]);

    const handleVersionRestored = useCallback(async (project: CanvasProject) => {
        setProjectLoaded(false);
        historyPausedRef.current = true;
        try {
            const restoredNodes = await hydrateCanvasImages(resetInterruptedGeneration(project.nodes));
            const migrated = migrateDirectorCanvas(restoredNodes, project.directorScenes || []);
            const restoredSessions = await hydrateAssistantImages(project.chatSessions || []);
            const nextProject: CanvasProject = {
                ...project,
                id: projectId,
                nodes: migrated.nodes,
                directorScenes: migrated.directorScenes,
                chatSessions: restoredSessions,
                updatedAt: new Date().toISOString(),
            };
            useCanvasStore.getState().restoreProject(nextProject);
            setNodes(migrated.nodes);
            setConnections(project.connections);
            setChatSessions(restoredSessions);
            setActiveChatId(project.activeChatId || null);
            setBackgroundMode(project.backgroundMode);
            setShowImageInfo(project.showImageInfo || false);
            setViewport(project.viewport);
            historyRef.current = { past: [], future: [] };
            if (historyCommitTimerRef.current) {
                clearTimeout(historyCommitTimerRef.current);
                historyCommitTimerRef.current = null;
            }
            lastHistoryRef.current = {
                nodes: restoredNodes,
                connections: project.connections,
                chatSessions: restoredSessions,
                activeChatId: project.activeChatId || null,
                backgroundMode: project.backgroundMode,
                showImageInfo: project.showImageInfo || false,
            };
            setHistoryState({ canUndo: false, canRedo: false });
            setTitleDraft(project.title);
            setProjectLoaded(true);
        } finally {
            historyPausedRef.current = false;
        }
    }, [projectId]);

    const exportCurrentProject = useCallback(async () => {
        const project = useCanvasStore.getState().projects.find((item) => item.id === projectId);
        if (!project) return message.error(t("canvas.projectPage.notFound"));
        const hide = message.loading(t("canvas.projectPage.exporting"), 0);
        try {
            await exportCanvasProjects([project], project.title || t("canvas.title"));
            message.success(t("canvas.projectPage.exported"));
        } catch (error) {
            console.error(error);
            message.error(t("canvas.sidePanel.exportFailed"));
        } finally {
            hide();
        }
    }, [message, projectId, t]);

    const handleCanvasMouseDown = useCallback(
        (event: ReactPointerEvent<HTMLDivElement>) => {
            setContextMenu(null);
            setNodeCreatePosition(null);
            setHoveredNodeId(null);
            setToolbarNodeId(null);
            setDialogNodeId(null);
            if (pendingConnectionCreateRef.current) cancelPendingConnectionCreate();
            if (event.button !== 0) return;

            const world = screenToCanvas(event.clientX, event.clientY);
            const nextSelectionBox = {
                startWorldX: world.x,
                startWorldY: world.y,
                currentWorldX: world.x,
                currentWorldY: world.y,
                additive: event.shiftKey,
                initialSelectedNodeIds: event.shiftKey ? Array.from(selectedNodeIdsRef.current) : [],
            };
            selectionBoxRef.current = nextSelectionBox;
            setSelectionBox(nextSelectionBox);
            if (!event.shiftKey) {
                setSelectedNodeIds(new Set());
            }

            setSelectedConnectionId(null);
        },
        [cancelPendingConnectionCreate, screenToCanvas],
    );

    // Selection-only logic shared by the bubbling drag entry point and outer capture handler.
    // Returns the single target ID after the click, or null for multi-selection or deselection, to sync the toolbar.
    const selectNodeByEvent = useCallback((event: Pick<ReactMouseEvent, "shiftKey" | "metaKey" | "ctrlKey">, nodeId: string) => {
        const nextSelected = new Set(selectedNodeIdsRef.current);
        if (event.shiftKey || event.metaKey || event.ctrlKey) {
            if (nextSelected.has(nodeId)) nextSelected.delete(nodeId);
            else nextSelected.add(nodeId);
        } else if (!nextSelected.has(nodeId)) {
            nextSelected.clear();
            nextSelected.add(nodeId);
        }
        setSelectedNodeIds(nextSelected);
        const soloId = nextSelected.size === 1 && nextSelected.has(nodeId) ? nodeId : null;
        setToolbarNodeId(soloId);
        return { nextSelected, soloId };
    }, []);

    // Capture-phase selection lets any inner element, including textarea or iframe, select the node and show its toolbar.
    // It only selects; body onMouseDown still starts dragging, so text selection inside editors does not drag the node.
    // Cache the capture result for the following bubbling drag handler to avoid applying shift-selection twice.
    const pendingSelectionRef = useRef<Set<string> | null>(null);
    const handleNodeSelectCapture = useCallback(
        (event: ReactMouseEvent, nodeId: string) => {
            if (event.button !== 0) return;
            setContextMenu(null);
            setHoveredNodeId(null);
            setSelectedConnectionId(null);
            const { nextSelected } = selectNodeByEvent(event, nodeId);
            pendingSelectionRef.current = nextSelected;
        },
        [selectNodeByEvent],
    );

    const handleNodeMouseDown = useCallback((event: ReactMouseEvent, nodeId: string) => {
        event.stopPropagation();
        // Capture already selected the node; this only starts dragging, with a fallback selection if capture did not run.
        const currentNodes = nodesRef.current;
        const nextSelected = pendingSelectionRef.current ?? selectNodeByEvent(event, nodeId).nextSelected;
        pendingSelectionRef.current = null;
        const dragIds = new Set(nextSelected);
        currentNodes.forEach((node) => {
            if (!nextSelected.has(node.id)) return;
            if (node.type === CanvasNodeType.Group) {
                currentNodes.forEach((child) => {
                    if (child.metadata?.groupId === node.id) dragIds.add(child.id);
                });
            }
        });
        dragRef.current = {
            isDraggingNode: true,
            hasMoved: false,
            startX: event.clientX,
            startY: event.clientY,
            initialSelectedNodes: currentNodes.filter((node) => dragIds.has(node.id)).map((node) => ({ id: node.id, x: node.position.x, y: node.position.y })),
        };
        historyPausedRef.current = true;
        nodeDraggingRef.current = true;
        setIsNodeDragging(true);
    }, []);

    const finishNodeDrag = useCallback((clientX?: number, clientY?: number) => {
        if (rafRef.current) {
            cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
        }
        if (!dragRef.current.isDraggingNode) return;

        const didMove = dragRef.current.hasMoved;
        const wasClick = !didMove && dragRef.current.initialSelectedNodes.length === 1;
        const clickedNodeId = dragRef.current.initialSelectedNodes[0]?.id;
        const currentViewport = viewportRef.current;
        const dx = clientX == null ? 0 : (clientX - dragRef.current.startX) / currentViewport.k;
        const dy = clientY == null ? 0 : (clientY - dragRef.current.startY) / currentViewport.k;
        const initialPositions = dragRef.current.initialSelectedNodes;

        historyPausedRef.current = false;
        nodeDraggingRef.current = false;
        setIsNodeDragging(false);
        setDropTargetGroupId(null);
        if (didMove && clientX != null && clientY != null) {
            const movedIds = new Set(initialPositions.map((item) => item.id));
            setNodes((prev) => {
                const moved = prev.map((node) => {
                    const initial = initialPositions.find((item) => item.id === node.id);
                    return initial ? { ...node, position: { x: initial.x + dx, y: initial.y + dy } } : node;
                });
                const targetGroup = findGroupDropTarget(movedIds, moved);
                if (targetGroup) return snapNodesIntoGroup(movedIds, moved, targetGroup);
                return moved.map((node) => {
                    if (!movedIds.has(node.id) || node.type === CanvasNodeType.Group) return node;
                    const groupId = findContainingGroupId(node, moved);
                    if (node.metadata?.groupId === groupId) return node;
                    return { ...node, metadata: { ...node.metadata, groupId } };
                });
            });
        }

        dragRef.current.isDraggingNode = false;
        dragRef.current.hasMoved = false;
        dragRef.current.initialSelectedNodes = [];

        // Dragging over <video>/<audio controls> still synthesizes a click on mouseup; swallow it so play/pause is not toggled.
        if (didMove) {
            const swallowClick = (event: MouseEvent) => {
                event.preventDefault();
                event.stopImmediatePropagation();
                window.removeEventListener("click", swallowClick, true);
            };
            window.addEventListener("click", swallowClick, true);
            window.setTimeout(() => window.removeEventListener("click", swallowClick, true), 100);
        }

        if (wasClick && clickedNodeId) {
            const clickedNode = nodesRef.current.find((node) => node.id === clickedNodeId);
            const clickedDefinition = clickedNode ? getNodeDefinition(clickedNode.type) : undefined;
            if (clickedDefinition?.hidePanel) {
                // Clicking a display-only plugin node selects it without opening a lower panel.
                setDialogNodeId((current) => (current === clickedNodeId ? current : null));
            } else if (clickedNode?.type !== CanvasNodeType.Group) {
                setDialogNodeId(clickedNodeId);
            }
        }
    }, []);

    const handleGlobalMouseMove = useCallback(
        (event: MouseEvent) => {
            const currentViewport = viewportRef.current;

            if (dragRef.current.isDraggingNode) {
                if (event.buttons === 0) {
                    finishNodeDrag(event.clientX, event.clientY);
                    return;
                }
                const dx = (event.clientX - dragRef.current.startX) / currentViewport.k;
                const dy = (event.clientY - dragRef.current.startY) / currentViewport.k;
                const initialPositions = dragRef.current.initialSelectedNodes;
                if (Math.abs(event.clientX - dragRef.current.startX) > 3 || Math.abs(event.clientY - dragRef.current.startY) > 3) {
                    dragRef.current.hasMoved = true;
                }

                const movedIds = new Set(initialPositions.map((item) => item.id));
                const previewNodes = nodesRef.current.map((node) => {
                    const initial = initialPositions.find((item) => item.id === node.id);
                    return initial ? { ...node, position: { x: initial.x + dx, y: initial.y + dy } } : node;
                });
                setDropTargetGroupId(findGroupDropTarget(movedIds, previewNodes)?.id || null);

                if (rafRef.current) cancelAnimationFrame(rafRef.current);
                rafRef.current = requestAnimationFrame(() => {
                    setNodes((prev) =>
                        prev.map((node) => {
                            const initial = initialPositions.find((item) => item.id === node.id);
                            return initial ? { ...node, position: { x: initial.x + dx, y: initial.y + dy } } : node;
                        }),
                    );
                    rafRef.current = null;
                });
                return;
            }

            if (connectingParamsRef.current && !pendingConnectionCreateRef.current) {
                const dropTarget = getConnectionDropTarget(event.clientX, event.clientY, connectingParamsRef.current);
                connectionTargetNodeIdRef.current = dropTarget.nodeId;
                setConnectionTargetNodeId(dropTarget.nodeId);
                setMouseWorld(screenToCanvas(event.clientX, event.clientY));
            }
        },
        [finishNodeDrag, getConnectionDropTarget, screenToCanvas],
    );

    const handleGlobalPointerMove = useCallback(
        (event: PointerEvent) => {
            const currentSelection = selectionBoxRef.current;
            if (!currentSelection) return;

            if (event.buttons === 0) {
                selectionBoxRef.current = null;
                setSelectionBox(null);
                return;
            }

            const world = screenToCanvas(event.clientX, event.clientY);
            const rectX = Math.min(currentSelection.startWorldX, world.x);
            const rectY = Math.min(currentSelection.startWorldY, world.y);
            const rectW = Math.abs(world.x - currentSelection.startWorldX);
            const rectH = Math.abs(world.y - currentSelection.startWorldY);
            const nextSelected = new Set<string>(currentSelection.additive ? currentSelection.initialSelectedNodeIds : []);

            nodesRef.current
                .forEach((node) => {
                    const intersects = rectX < node.position.x + node.width && rectX + rectW > node.position.x && rectY < node.position.y + node.height && rectY + rectH > node.position.y;

                    if (intersects) nextSelected.add(node.id);
                });

            const nextSelectionBox = { ...currentSelection, currentWorldX: world.x, currentWorldY: world.y };
            selectionBoxRef.current = nextSelectionBox;
            setSelectionBox(nextSelectionBox);
            setSelectedNodeIds(nextSelected);
        },
        [screenToCanvas],
    );

    const handleGlobalMouseUp = useCallback(
        (event: MouseEvent) => {
            finishNodeDrag(event.clientX, event.clientY);

            selectionBoxRef.current = null;
            setSelectionBox(null);

            if (pendingConnectionCreateRef.current) return;

            const currentConnection = connectingParamsRef.current;
            if (currentConnection) {
                const dropTarget = getConnectionDropTarget(event.clientX, event.clientY, currentConnection);
                if (dropTarget.nodeId) {
                    connectNodes(currentConnection, dropTarget.nodeId);
                    setConnecting(null);
                } else if (dropTarget.isNearNode) {
                    setConnecting(null);
                } else {
                    setMouseWorld(screenToCanvas(event.clientX, event.clientY));
                    setPendingConnectionCreate({ connection: currentConnection, position: screenToCanvas(event.clientX, event.clientY) });
                }
            }
        },
        [connectNodes, finishNodeDrag, getConnectionDropTarget, screenToCanvas, setConnecting],
    );

    useEffect(() => {
        const handlePointerUp = (event: PointerEvent) => finishNodeDrag(event.clientX, event.clientY);
        const cancelNodeDrag = () => finishNodeDrag();
        const handleVisibility = () => {
            if (document.visibilityState === "hidden") cancelNodeDrag();
        };
        window.addEventListener("mousemove", handleGlobalMouseMove);
        window.addEventListener("mouseup", handleGlobalMouseUp);
        window.addEventListener("pointerup", handlePointerUp);
        window.addEventListener("pointercancel", cancelNodeDrag);
        window.addEventListener("blur", cancelNodeDrag);
        document.addEventListener("visibilitychange", handleVisibility);
        window.addEventListener("pointermove", handleGlobalPointerMove);
        return () => {
            window.removeEventListener("mousemove", handleGlobalMouseMove);
            window.removeEventListener("mouseup", handleGlobalMouseUp);
            window.removeEventListener("pointerup", handlePointerUp);
            window.removeEventListener("pointercancel", cancelNodeDrag);
            window.removeEventListener("blur", cancelNodeDrag);
            document.removeEventListener("visibilitychange", handleVisibility);
            window.removeEventListener("pointermove", handleGlobalPointerMove);
        };
    }, [finishNodeDrag, handleGlobalMouseMove, handleGlobalMouseUp, handleGlobalPointerMove]);

    const beginRemoteUploadTip = useCallback(() => {
        remoteUploadCountRef.current += 1;
        if (!remoteUploadHideRef.current) {
            remoteUploadHideRef.current = message.loading(t("canvas.projectPage.uploadingToCloud"), 0);
        }
    }, [message, t]);

    const endRemoteUploadTip = useCallback(
        (failed = false) => {
            remoteUploadCountRef.current = Math.max(0, remoteUploadCountRef.current - 1);
            if (remoteUploadCountRef.current > 0) return;
            remoteUploadHideRef.current?.();
            remoteUploadHideRef.current = null;
            if (failed) message.warning(t("canvas.projectPage.remoteUploadFailed"));
        },
        [message, t],
    );

    const createImageFileNode = useCallback(async (file: File, position: Position, options?: { openDialog?: boolean }) => {
        const id = `image-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        beginRemoteUploadTip();
        let image;
        try {
            image = await uploadImage(file);
            endRemoteUploadTip(false);
        } catch (error) {
            endRemoteUploadTip(true);
            throw error;
        }
        const size = fitNodeSize(image.width, image.height);
        const newNode: CanvasNodeData = {
            id,
            type: CanvasNodeType.Image,
            title: file.name,
            position: { x: position.x - size.width / 2, y: position.y - size.height / 2 },
            width: size.width,
            height: size.height,
            metadata: imageMetadata(image),
        };

        setNodes((prev) => [...prev, newNode]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        if (options?.openDialog !== false) {
            setDialogNodeId(id);
        }
        return { id, width: size.width, height: size.height };
    }, [beginRemoteUploadTip, endRemoteUploadTip]);

    const createVideoFileNode = useCallback(async (file: File, position: Position, options?: { openDialog?: boolean }) => {
        const id = `video-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        beginRemoteUploadTip();
        let video;
        try {
            video = await uploadMediaFile(file, "video");
            endRemoteUploadTip(false);
        } catch (error) {
            endRemoteUploadTip(true);
            throw error;
        }
        const size = fitNodeSize(video.width || 1280, video.height || 720, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
        setNodes((prev) => [
            ...prev,
            {
                id,
                type: CanvasNodeType.Video,
                title: file.name,
                position: { x: position.x - size.width / 2, y: position.y - size.height / 2 },
                width: size.width,
                height: size.height,
                metadata: videoMetadata(video),
            },
        ]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        if (options?.openDialog !== false) {
            setDialogNodeId(id);
        }
        return { id, width: size.width, height: size.height };
    }, [beginRemoteUploadTip, endRemoteUploadTip]);

    const createAudioFileNode = useCallback(async (file: File, position: Position, options?: { openDialog?: boolean }) => {
        const id = `audio-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        beginRemoteUploadTip();
        let audio;
        try {
            audio = await uploadMediaFile(file, "audio");
            endRemoteUploadTip(false);
        } catch (error) {
            endRemoteUploadTip(true);
            throw error;
        }
        const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
        setNodes((prev) => [
            ...prev,
            {
                id,
                type: CanvasNodeType.Audio,
                title: file.name,
                position: { x: position.x - spec.width / 2, y: position.y - spec.height / 2 },
                width: spec.width,
                height: spec.height,
                metadata: audioMetadata(audio),
            },
        ]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        if (options?.openDialog !== false) {
            setDialogNodeId(id);
        }
        return { id, width: spec.width, height: spec.height };
    }, [beginRemoteUploadTip, endRemoteUploadTip]);

    const createTextNodeFromClipboard = useCallback(
        (text: string) => {
            const trimmed = text.trim();
            if (!trimmed) return false;

            const node = {
                ...createCanvasNode(CanvasNodeType.Text, getCanvasCenter(), { content: trimmed, status: NODE_STATUS_SUCCESS }),
                title: trimmed.slice(0, 32) || t("canvas.projectPage.clipboardText"),
            };

            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([node.id]));
            setSelectedConnectionId(null);
            setContextMenu(null);
            setDialogNodeId(node.id);
            return true;
        },
        [getCanvasCenter, t],
    );

    const pasteSystemClipboard = useCallback(async () => {
        try {
            const nativeImage = await readClipboardImage();
            if (nativeImage) {
                const hide = message.loading(t("canvas.projectPage.uploadingClipboardImage"), 0);
                try {
                    await createImageFileNode(nativeImage, getCanvasCenter());
                    message.success(t("canvas.projectPage.clipboardImageAdded"));
                } catch (error) {
                    console.error(error);
                    message.error(error instanceof Error && error.message ? error.message : t("canvas.projectPage.uploadFailed"));
                } finally {
                    hide();
                }
                return;
            }
            const nativeText = await readClipboardText();
            if (nativeText && createTextNodeFromClipboard(nativeText)) {
                message.success(t("canvas.projectPage.clipboardTextAdded"));
                return;
            }
        } catch {
            // Fall through to the browser clipboard API.
        }

        if (!navigator.clipboard) return;

        const items = await navigator.clipboard.read();
        const imageItem = items.find((item) => item.types.some((type) => type.startsWith("image/")));
        if (imageItem) {
            const imageType = imageItem.types.find((type) => type.startsWith("image/"));
            if (!imageType) return;
            const blob = await imageItem.getType(imageType);
            const file = new File([blob], "clipboard-image.png", { type: imageType });
            const hide = message.loading(t("canvas.projectPage.uploadingClipboardImage"), 0);
            try {
                await createImageFileNode(file, getCanvasCenter());
                message.success(t("canvas.projectPage.clipboardImageAdded"));
            } catch (error) {
                console.error(error);
                message.error(error instanceof Error && error.message ? error.message : t("canvas.projectPage.uploadFailed"));
            } finally {
                hide();
            }
            return;
        }

        const text = await navigator.clipboard.readText();
        if (createTextNodeFromClipboard(text)) message.success(t("canvas.projectPage.clipboardTextAdded"));
    }, [createImageFileNode, createTextNodeFromClipboard, getCanvasCenter, message, t]);

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            // Keep typing surfaces (agent composer, CodeMirror, inputs) on text undo/redo — not canvas history.
            if (isEditableShortcutTarget(event.target)) return;

            const key = event.key.toLowerCase();
            const isModifierShortcut = event.metaKey || event.ctrlKey;

            if (isModifierShortcut && key === "c" && window.getSelection()?.toString()) return;

            if (isModifierShortcut && !event.altKey && key === "s") {
                event.preventDefault();
                void saveCurrentProject();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "z") {
                event.preventDefault();
                if (event.shiftKey) redoCanvas();
                else undoCanvas();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "y") {
                event.preventDefault();
                redoCanvas();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "a") {
                event.preventDefault();
                setSelectedNodeIds(new Set(nodesRef.current.map((node) => node.id)));
                setSelectedConnectionId(null);
                setContextMenu(null);
                setSelectionBox(null);
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "c") {
                event.preventDefault();
                copySelectedNodes();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "v") {
                event.preventDefault();
                if (!pasteCopiedNodes()) void pasteSystemClipboard();
                return;
            }

            if (event.key === "Delete" || event.key === "Backspace") {
                if (selectedNodeIdsRef.current.size) {
                    deleteNodes(new Set(selectedNodeIdsRef.current));
                } else if (selectedConnectionId) {
                    deleteConnection(selectedConnectionId);
                }
            }

            if (event.key === "Escape") {
                setSelectedNodeIds(new Set());
                setSelectedConnectionId(null);
                setContextMenu(null);
                setNodeCreatePosition(null);
                setSelectionBox(null);
                setConnecting(null);
                setHoveredNodeId(null);
                setToolbarNodeId(null);
                setDialogNodeId(null);
                setInfoNodeId(null);
                setCropNodeId(null);
                setMaskEditNodeId(null);
                setPendingConnectionCreate(null);
            }
        };

        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [copySelectedNodes, deleteConnection, deleteNodes, pasteCopiedNodes, pasteSystemClipboard, redoCanvas, saveCurrentProject, selectedConnectionId, setConnecting, undoCanvas]);

    const handleConnectStart = useCallback(
        (event: ReactMouseEvent, nodeId: string, handleType: "source" | "target") => {
            event.stopPropagation();
            setMouseWorld(screenToCanvas(event.clientX, event.clientY));
            setConnecting({ nodeId, handleType });
            connectionTargetNodeIdRef.current = null;
            setConnectionTargetNodeId(null);
            setSelectedConnectionId(null);
        },
        [screenToCanvas, setConnecting],
    );

    const handleNodeResize = useCallback((nodeId: string, width: number, height: number, position?: Position) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, width, height, position: position || node.position } : node)));
    }, []);

    const handleNodeResizeStart = useCallback(() => {
        historyPausedRef.current = true;
        setIsNodeResizing(true);
    }, []);
    const handleNodeResizeEnd = useCallback(() => {
        historyPausedRef.current = false;
        setIsNodeResizing(false);
    }, []);

    const toggleNodeFreeResize = useCallback((nodeId: string) => {
        setNodes((prev) =>
            prev.map((node) => {
                if (node.id !== nodeId) return node;
                const freeResize = !node.metadata?.freeResize;
                if (freeResize || node.type !== CanvasNodeType.Image) return { ...node, metadata: { ...node.metadata, freeResize } };
                const ratio = (node.metadata?.naturalWidth || node.width) / (node.metadata?.naturalHeight || node.height || 1);
                const height = node.width / ratio;
                return { ...node, height, position: { x: node.position.x, y: node.position.y + node.height / 2 - height / 2 }, metadata: { ...node.metadata, freeResize } };
            }),
        );
    }, []);

    const handleNodeContentChange = useCallback((nodeId: string, content: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, content } } : node)));
    }, []);

    const handleNodeTitleChange = useCallback((nodeId: string, title: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, title } : node)));
    }, []);

    const handleImageNaturalSize = useCallback((nodeId: string, width: number, height: number) => {
        if (width <= 0 || height <= 0) return;
        setNodes((prev) =>
            prev.map((node) => {
                if (node.id !== nodeId || node.type !== CanvasNodeType.Image || node.metadata?.freeResize) return node;
                const prevW = node.metadata?.naturalWidth || 0;
                const prevH = node.metadata?.naturalHeight || 0;
                const sameMeta = prevW === width && prevH === height;
                const nodeRatio = node.width / Math.max(1, node.height);
                const imageRatio = width / height;
                const ratioClose = Math.abs(nodeRatio - imageRatio) < 0.02;
                if (sameMeta && ratioClose) return node;
                const imageConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
                const nextSize = fitNodeSize(width, height, imageConfig.width, imageConfig.height);
                const center = { x: node.position.x + node.width / 2, y: node.position.y + node.height / 2 };
                return {
                    ...node,
                    width: nextSize.width,
                    height: nextSize.height,
                    position: { x: center.x - nextSize.width / 2, y: center.y - nextSize.height / 2 },
                    metadata: {
                        ...node.metadata,
                        naturalWidth: width,
                        naturalHeight: height,
                        images: node.metadata?.images?.map((image) => {
                            const primaryId = node.metadata?.primaryImageId || node.metadata?.images?.[0]?.id;
                            return image.id === primaryId ? { ...image, naturalWidth: width, naturalHeight: height } : image;
                        }),
                    },
                };
            }),
        );
    }, []);

    const toggleBatchExpanded = useCallback((nodeId: string) => {
        setExpandedImageNodeIds((current) => {
            const next = new Set(current);
            if (next.has(nodeId)) next.delete(nodeId);
            else next.add(nodeId);
            return next;
        });
    }, []);

    const setBatchPrimary = useCallback((nodeId: string, imageId: string) => {
        setNodes((prev) =>
            prev.map((node) => {
                if (node.id !== nodeId) return node;
                const image = node.metadata?.images?.find((item) => item.id === imageId);
                if (!image?.content) return node;
                const edge = Math.max(node.width, node.height);
                const size = node.metadata?.freeResize
                    ? { width: node.width, height: node.height }
                    : imageNodeSizeFromUpload(image.naturalWidth, image.naturalHeight, node.metadata?.size, edge, edge);
                return {
                    ...node,
                    position: { x: node.position.x + node.width / 2 - size.width / 2, y: node.position.y + node.height / 2 - size.height / 2 },
                    ...size,
                    metadata: {
                        ...node.metadata,
                        content: image.content,
                        storageKey: image.storageKey,
                        naturalWidth: image.naturalWidth,
                        naturalHeight: image.naturalHeight,
                        bytes: image.bytes,
                        mimeType: image.mimeType,
                        primaryImageId: image.id,
                    },
                };
            }),
        );
    }, []);

    const duplicateBatchImage = useCallback((node: CanvasNodeData, imageId: string) => {
        const image = node.metadata?.images?.find((item) => item.id === imageId);
        if (!image?.content) return;
        const id = nanoid();
        const edge = Math.max(node.width, node.height);
        const size = imageNodeSizeFromUpload(image.naturalWidth, image.naturalHeight, node.metadata?.size, edge, edge);
        const copy: CanvasNodeData = {
            id,
            type: CanvasNodeType.Image,
            title: node.title,
            position: { x: node.position.x + node.width * 2 + 96, y: node.position.y + node.height / 2 - size.height / 2 },
            ...size,
            metadata: {
                content: image.content,
                storageKey: image.storageKey,
                naturalWidth: image.naturalWidth,
                naturalHeight: image.naturalHeight,
                bytes: image.bytes,
                mimeType: image.mimeType,
                status: NODE_STATUS_SUCCESS,
                prompt: node.metadata?.prompt,
                generationType: node.metadata?.generationType,
                model: node.metadata?.model,
                size: node.metadata?.size,
                quality: node.metadata?.quality,
                imageResolution: node.metadata?.imageResolution,
                background: node.metadata?.background,
                references: node.metadata?.references,
            },
        };
        setNodes((prev) => [...prev, copy]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        setDialogNodeId(id);
    }, []);

    const syncMentionConnectionsAfterPromptEdit = useCallback((consumerNodeId: string, previousPrompt: string, nextPrompt: string) => {
        setConnections((prev) => {
            const next = pruneRemovedMentionConnections(consumerNodeId, previousPrompt, nextPrompt, nodesRef.current, prev);
            return next === prev ? prev : next;
        });
    }, []);

    const handleNodePromptChange = useCallback(
        (nodeId: string, prompt: string) => {
            const previous = nodesRef.current.find((node) => node.id === nodeId)?.metadata?.prompt || "";
            setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, prompt } } : node)));
            syncMentionConnectionsAfterPromptEdit(nodeId, previous, prompt);
        },
        [syncMentionConnectionsAfterPromptEdit],
    );

    const handleConfigNodeChange = useCallback(
        (nodeId: string, patch: Partial<CanvasNodeData["metadata"]>) => {
            const nextPatch = patch || {};
            if (typeof nextPatch.composerContent === "string" || typeof nextPatch.prompt === "string") {
                const current = nodesRef.current.find((node) => node.id === nodeId);
                const previous = current?.metadata?.composerContent ?? current?.metadata?.prompt ?? "";
                const next =
                    typeof nextPatch.composerContent === "string"
                        ? nextPatch.composerContent
                        : typeof nextPatch.prompt === "string"
                          ? nextPatch.prompt
                          : previous;
                syncMentionConnectionsAfterPromptEdit(nodeId, previous, next);
            }
            setNodes((prev) => prev.map((node) => (node.id === nodeId ? applyNodeConfigPatch(node, nextPatch) : node)));
        },
        [syncMentionConnectionsAfterPromptEdit],
    );

    const downloadNodeImage = useCallback((node: CanvasNodeData) => {
        if ((node.type !== CanvasNodeType.Image && node.type !== CanvasNodeType.Video && node.type !== CanvasNodeType.Audio) || !node.metadata?.content) return;
        const url = node.metadata.content;
        if (url.startsWith("data:") || url.startsWith("blob:")) {
            saveAs(url, `canvas-${node.type}-${node.id}.${node.type === CanvasNodeType.Video ? "mp4" : node.type === CanvasNodeType.Audio ? audioExtension(node.metadata.mimeType) : imageExtension(url)}`);
            return;
        }
        window.open(url, "_blank", "noopener,noreferrer");
    }, []);

    const downloadBatchImage = useCallback((node: CanvasNodeData, imageId: string) => {
        const image = node.metadata?.images?.find((item) => item.id === imageId);
        if (!image?.content) return;
        const url = image.content;
        if (url.startsWith("data:") || url.startsWith("blob:")) {
            saveAs(url, `canvas-image-${node.id}-${image.id}.${imageExtension(url)}`);
            return;
        }
        window.open(url, "_blank", "noopener,noreferrer");
    }, []);

    const saveNodeAsset = useCallback(
        async (node: CanvasNodeData) => {
            const folderFields = { source: "local", metadata: { folder: "/" } };

            if (node.type === CanvasNodeType.Text) {
                const content = node.metadata?.content?.trim();
                if (!content) return message.error(t("canvas.projectPage.noTextToSave"));
                addAsset({
                    kind: "text",
                    title: node.metadata?.prompt?.slice(0, 24) || t("canvas.projectPage.canvasText"),
                    coverUrl: "",
                    tags: [],
                    source: folderFields.source,
                    data: { content },
                    metadata: { source: "canvas", nodeId: node.id, folder: folderFields.metadata.folder },
                });
                message.success(t("common.addedToAssets"));
                return;
            }
            if (node.type === CanvasNodeType.Video) {
                if (!node.metadata?.content) return message.error(t("canvas.projectPage.noVideoToSave"));
                const content = node.metadata.content;
                addAsset({
                    kind: "video",
                    title: node.metadata?.prompt?.slice(0, 24) || t("canvas.projectPage.canvasVideo"),
                    coverUrl: "",
                    tags: [],
                    source: folderFields.source,
                    data: {
                        url: content,
                        storageKey: node.metadata.storageKey,
                        width: Math.round(Number(node.metadata?.naturalWidth) || node.width || 0),
                        height: Math.round(Number(node.metadata?.naturalHeight) || node.height || 0),
                        bytes: node.metadata.bytes || 0,
                        mimeType: node.metadata.mimeType || "video/mp4",
                    },
                    metadata: {
                        source: "canvas",
                        nodeId: node.id,
                        folder: folderFields.metadata.folder,
                        prompt: node.metadata?.prompt,
                        ...( /^https?:\/\//i.test(content) ? { upstreamUrl: content } : {}),
                    },
                });
                message.success(t("common.addedToAssets"));
                return;
            }
            if (!node.metadata?.content) return message.error(t("canvas.projectPage.noImageToSave"));
            const dataUrl = node.metadata.storageKey ? "" : node.metadata.content;
            addAsset({
                kind: "image",
                title: node.metadata?.prompt?.slice(0, 24) || t("canvas.projectPage.canvasImage"),
                coverUrl: node.metadata.content,
                tags: [],
                source: folderFields.source,
                data: {
                    dataUrl,
                    storageKey: node.metadata.storageKey,
                    width: Math.round(Number(node.metadata.naturalWidth) || node.width || 0),
                    height: Math.round(Number(node.metadata.naturalHeight) || node.height || 0),
                    bytes: node.metadata.bytes || getDataUrlByteSize(dataUrl),
                    mimeType: node.metadata.mimeType || "image/png",
                },
                metadata: {
                    source: "canvas",
                    nodeId: node.id,
                    folder: folderFields.metadata.folder,
                    prompt: node.metadata?.prompt,
                },
            });
            message.success(t("common.addedToAssets"));
        },
        [addAsset, message, t],
    );

    const createImageReversePromptNodes = useCallback(
        (node: CanvasNodeData) => {
            if (node.type !== CanvasNodeType.Image || !node.metadata?.content) {
                message.warning(t("canvas.projectPage.emptyReverse"));
                return;
            }

            const gap = 96;
            const textSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Text];
            const configSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Config];
            const centerY = node.position.y + node.height / 2;
            const textNode = {
                ...createCanvasNode(CanvasNodeType.Text, { x: node.position.x + node.width + gap + textSpec.width / 2, y: centerY }, { content: t("canvas.projectPage.reversePreset"), prompt: t("canvas.projectPage.reversePreset"), status: NODE_STATUS_SUCCESS, fontSize: 14 }),
                title: t("canvas.projectPage.reverseTitle"),
            };
            const configNode = {
                ...createCanvasNode(
                    CanvasNodeType.Config,
                    { x: textNode.position.x + textNode.width + gap + configSpec.width / 2, y: centerY },
                    {
                        generationMode: "text",
                        model: effectiveConfig.textModel || effectiveConfig.model || defaultConfig.textModel,
                        count: 1,
                        composerContent: t("canvas.reverseComposer", { imageId: node.id, textId: textNode.id }),
                    },
                ),
                title: t("canvas.projectPage.reverseConfigTitle"),
            };

            setNodes((prev) => [...prev, textNode, configNode]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: configNode.id }, { id: nanoid(), fromNodeId: textNode.id, toNodeId: configNode.id }]);
            setSelectedNodeIds(new Set([configNode.id]));
            setSelectedConnectionId(null);
            setDialogNodeId(configNode.id);
            setContextMenu(null);
        },
        [effectiveConfig.model, effectiveConfig.textModel, message, t],
    );

    const cropImageNode = useCallback(async (node: CanvasNodeData, crop: CanvasImageCropRect) => {
        const source = await imageToDataUrl({
            url: node.metadata?.content,
            dataUrl: node.metadata?.content,
            storageKey: node.metadata?.storageKey,
        });
        if (!source) return;
        const cropped = await cropDataUrl(source, crop);
        const image = await uploadImage(cropped);
        const width = Math.min(node.width, Math.max(220, image.width));
        const childId = nanoid();
        const child: CanvasNodeData = {
            id: childId,
            type: CanvasNodeType.Image,
            title: t("canvas.projectPage.croppedTitle"),
            position: { x: node.position.x + node.width + 96, y: node.position.y },
            width,
            height: width * (image.height / image.width),
            metadata: {
                ...imageMetadata(image),
                prompt: node.metadata?.prompt,
            },
        };
        setNodes((prev) => [...prev, child]);
        setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
        setSelectedNodeIds(new Set([childId]));
        setDialogNodeId(childId);
        setCropNodeId(null);
        setCropEditorUrl("");
    }, [t]);

    const compressImageNode = useCallback(
        async (node: CanvasNodeData) => {
            const hide = message.loading(t("canvas.projectPage.compressing"), 0);
            try {
                const source = await imageToDataUrl({
                    url: node.metadata?.content,
                    dataUrl: node.metadata?.content,
                    storageKey: node.metadata?.storageKey,
                });
                if (!source) {
                    message.warning(t("canvas.projectPage.noImageToCompress"));
                    return;
                }
                const blob = await (await fetch(source)).blob();
                const compressed = await compressImageBlob(blob);
                const image = await uploadImage(compressed);
                const size = fitNodeSize(image.width, image.height);
                const childId = nanoid();
                const child: CanvasNodeData = {
                    id: childId,
                    type: CanvasNodeType.Image,
                    title: t("canvas.projectPage.compressedTitle"),
                    position: { x: node.position.x + node.width + 96, y: node.position.y },
                    width: size.width,
                    height: size.height,
                    metadata: {
                        ...imageMetadata(image),
                        prompt: node.metadata?.prompt,
                    },
                };
                setNodes((prev) => [...prev, child]);
                setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
                setSelectedNodeIds(new Set([childId]));
                setDialogNodeId(childId);
                message.success(t("canvas.projectPage.compressSuccess"));
            } catch (error) {
                message.error(error instanceof Error ? error.message : t("canvas.projectPage.compressFailed"));
            } finally {
                hide();
            }
        },
        [message, t],
    );

    const splitImageNode = useCallback(
        async (node: CanvasNodeData, params: CanvasImageSplitParams) => {
            if (!node.metadata?.content) return;
            setSplitNodeId(null);
            const pieces = await splitDataUrl(node.metadata.content, params);
            const gap = 16;
            const cellWidth = node.width / params.columns;
            const cellHeight = node.height / params.rows;
            const startX = node.position.x + node.width + 96;
            const startY = node.position.y;
            const childNodes = await Promise.all(
                pieces.map(async (piece) => {
                    const image = await uploadImage(piece.dataUrl);
                    const id = nanoid();
                    return {
                        id,
                        type: CanvasNodeType.Image,
                        title: t("canvas.projectPage.splitTitle", { name: node.title || t("assets.kinds.image"), row: piece.row + 1, column: piece.column + 1 }),
                        position: { x: startX + piece.column * (cellWidth + gap), y: startY + piece.row * (cellHeight + gap) },
                        width: cellWidth,
                        height: cellHeight,
                        metadata: {
                            ...imageMetadata(image),
                            prompt: node.metadata?.prompt,
                        },
                    } satisfies CanvasNodeData;
                }),
            );
            setNodes((prev) => [...prev, ...childNodes]);
            setConnections((prev) => [...prev, ...childNodes.map((child) => ({ id: nanoid(), fromNodeId: node.id, toNodeId: child.id }))]);
            setSelectedNodeIds(new Set(childNodes.map((child) => child.id)));
            setSelectedConnectionId(null);
            setDialogNodeId(null);
            message.success(t("canvas.projectPage.splitSuccess", { count: childNodes.length }));
        },
        [message, t],
    );

    const maskEditImageNode = useCallback(
        async (node: CanvasNodeData, payload: CanvasImageMaskEditPayload) => {
            if (!node.metadata?.content) return;
            const generationConfig = { ...buildGenerationConfig(effectiveConfig, node, "image"), count: "1", size: node.metadata?.size || "auto" };
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }
            const userPrompt = payload.prompt.trim();
            const prompt = t("canvas.projectPage.maskPrompt", { prompt: userPrompt });
            const childId = nanoid();
            const source = { id: node.id, name: `${node.title || node.id}.png`, type: node.metadata.mimeType || "image/png", dataUrl: node.metadata.content, storageKey: node.metadata.storageKey };
            const generationMetadata = buildImageGenerationMetadata("edit", generationConfig, 1, [source]);
            setMaskEditNodeId(null);
            if (!tryBeginNodeGeneration(childId)) return;
            setNodes((prev) => [
                ...prev,
                {
                    id: childId,
                    type: CanvasNodeType.Image,
                    title: userPrompt.slice(0, 32) || t("canvas.projectPage.maskResult"),
                    position: { x: node.position.x + node.width + 96, y: node.position.y },
                    width: node.width,
                    height: node.height,
                    metadata: { prompt, status: NODE_STATUS_LOADING, ...generationMetadata },
                },
            ]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
            setSelectedNodeIds(new Set([childId]));
            setSelectedConnectionId(null);
            setDialogNodeId(childId);
            const controller = startGenerationRequest(childId, node.id, childId);
            try {
                const image = await requestEdit(generationConfig, prompt, [source], { id: `${node.id}-mask`, name: "mask.png", type: "image/png", dataUrl: payload.maskDataUrl }, {
                    signal: controller.signal,
                    generationClientId: childId,
                    generationSource: "canvas",
                }).then((items) => items[0]);
                const uploaded = await uploadImage(image.dataUrl);
                const size = imageNodeSizeFromUpload(uploaded.width, uploaded.height, generationConfig.size, node.width, node.height);
                setNodes((prev) => prev.map((item) => (item.id === childId ? { ...item, width: size.width, height: size.height, metadata: { ...item.metadata, ...imageMetadata(uploaded), prompt, ...generationMetadata } } : item)));
                syncCanvasImageGenerationAsset({
                    clientId: childId,
                    prompt,
                    model: generationConfig.imageModel || generationConfig.model,
                    url: uploaded.url,
                    storageKey: uploaded.storageKey,
                    mimeType: uploaded.mimeType,
                    width: uploaded.width,
                    height: uploaded.height,
                    bytes: uploaded.bytes,
                    config: canvasImageAssetConfigFromAi(generationConfig, { mode: "edit", count: 1 }),
                });
            } catch (error) {
                if (isGenerationCanceled(error)) return;
                const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.maskFailed");
                message.error(errorDetails);
                setNodes((prev) => prev.map((item) => (item.id === childId ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item)));
            } finally {
                finishGenerationRequest(childId, controller);
                markNodeIdle(childId);
            }
        },
        [effectiveConfig, finishGenerationRequest, isAiConfigReady, markNodeIdle, message, openConfigDialog, startGenerationRequest, t, tryBeginNodeGeneration],
    );

    const upscaleImageNode = useCallback(async (node: CanvasNodeData, params: CanvasImageUpscaleParams) => {
        if (!node.metadata?.content) return;
        setUpscaleNodeId(null);
        const upscaled = await upscaleDataUrl(node.metadata.content, params);
        const image = await uploadImage(upscaled);
        const size = fitNodeSize(image.width, image.height);
        const childId = nanoid();
        const child: CanvasNodeData = {
            id: childId,
            type: CanvasNodeType.Image,
            title: "Upscaled Image",
            position: { x: node.position.x + node.width + 96, y: node.position.y },
            width: size.width,
            height: size.height,
            metadata: {
                ...imageMetadata(image),
                prompt: node.metadata?.prompt,
            },
        };
        setNodes((prev) => [...prev, child]);
        setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
        setSelectedNodeIds(new Set([childId]));
        setDialogNodeId(childId);
    }, []);

    const faceMeshImageNode = useCallback(async (node: CanvasNodeData, resultDataUrl: string) => {
        if (!resultDataUrl) return;
        setFaceMeshNodeId(null);
        const image = await uploadImage(resultDataUrl);
        const size = fitNodeSize(image.width, image.height);
        const childId = nanoid();
        const child: CanvasNodeData = {
            id: childId,
            type: CanvasNodeType.Image,
            title: t("canvas.projectPage.faceMeshResult"),
            position: { x: node.position.x + node.width + 96, y: node.position.y },
            width: size.width,
            height: size.height,
            metadata: {
                ...imageMetadata(image),
                prompt: node.metadata?.prompt,
            },
        };
        setNodes((prev) => [...prev, child]);
        setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
        setSelectedNodeIds(new Set([childId]));
        setDialogNodeId(childId);
    }, [t]);

    const generateAngleNode = useCallback(
        async (node: CanvasNodeData, params: CanvasImageAngleParams) => {
            if (!node.metadata?.content) return;
            const generationConfig = { ...buildGenerationConfig(effectiveConfig, node, "image"), count: "1" };
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }
            const childId = nanoid();
            const imageConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
            const title = buildAngleLabel(params);
            const prompt = buildAnglePrompt(params);
            const generationMetadata = buildImageGenerationMetadata("edit", generationConfig, 1, [
                { id: node.id, name: `${node.title || node.id}.png`, type: node.metadata.mimeType || "image/png", dataUrl: node.metadata.content, storageKey: node.metadata.storageKey },
            ]);
            setAngleNodeId(null);
            if (!tryBeginNodeGeneration(childId)) return;
            const loadingSize =
                nodeSizeFromRatio(generationConfig.size, imageConfig.width, imageConfig.height) || imageConfig;
            setNodes((prev) => [
                ...prev,
                {
                    id: childId,
                    type: CanvasNodeType.Image,
                    title,
                    position: { x: node.position.x + node.width + 96, y: node.position.y },
                    width: loadingSize.width,
                    height: loadingSize.height,
                    metadata: { prompt, status: NODE_STATUS_LOADING, ...generationMetadata },
                },
            ]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
            setSelectedNodeIds(new Set([childId]));
            setDialogNodeId(childId);
            const controller = startGenerationRequest(childId, node.id, childId);
            try {
                const image = await requestEdit(
                    generationConfig,
                    prompt,
                    [{ id: node.id, name: `${node.title || node.id}.png`, type: node.metadata.mimeType || "image/png", dataUrl: node.metadata.content, storageKey: node.metadata.storageKey }],
                    undefined,
                    {
                        signal: controller.signal,
                        generationClientId: childId,
                        generationSource: "canvas",
                    },
                ).then((items) => items[0]);
                const uploaded = await uploadImage(image.dataUrl);
                const size = imageNodeSizeFromUpload(
                    uploaded.width,
                    uploaded.height,
                    generationConfig.size,
                    imageConfig.width,
                    imageConfig.height,
                );
                setNodes((prev) =>
                    prev.map((item) =>
                        item.id === childId
                            ? {
                                  ...item,
                                  width: size.width,
                                  height: size.height,
                                  position: {
                                      x: item.position.x + item.width / 2 - size.width / 2,
                                      y: item.position.y + item.height / 2 - size.height / 2,
                                  },
                                  metadata: { ...item.metadata, ...imageMetadata(uploaded), prompt, ...generationMetadata },
                              }
                            : item,
                    ),
                );
                syncCanvasImageGenerationAsset({
                    clientId: childId,
                    prompt,
                    model: generationConfig.imageModel || generationConfig.model,
                    url: uploaded.url,
                    storageKey: uploaded.storageKey,
                    mimeType: uploaded.mimeType,
                    width: uploaded.width,
                    height: uploaded.height,
                    bytes: uploaded.bytes,
                    config: canvasImageAssetConfigFromAi(generationConfig, { mode: "edit", count: 1 }),
                });
            } catch (error) {
                if (isGenerationCanceled(error)) return;
                const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                setNodes((prev) => prev.map((item) => (item.id === childId ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item)));
            } finally {
                finishGenerationRequest(childId, controller);
                markNodeIdle(childId);
            }
        },
        [effectiveConfig, finishGenerationRequest, markNodeIdle, openConfigDialog, startGenerationRequest, t, tryBeginNodeGeneration],
    );

    const handleFontSizeChange = useCallback((nodeId: string, fontSize: number) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, fontSize } } : node)));
    }, []);

    const handleUploadRequest = useCallback((nodeId?: string, position?: Position) => {
        uploadTargetRef.current = { nodeId, position };
        imageInputRef.current?.click();
    }, []);

    const handleImageInputChange = useCallback(
        async (event: ReactChangeEvent<HTMLInputElement>) => {
            const selected = Array.from(event.target.files || []);
            const files = selected.filter(
                (f) => f.type.startsWith("image/") || f.type.startsWith("video/") || isAudioFile(f),
            );
            if (!files.length) {
                if (selected.length) message.warning(t("canvas.projectPage.unsupportedFiles"));
                uploadTargetRef.current = null;
                event.target.value = "";
                return;
            }

            const hide = message.loading(t("canvas.projectPage.uploadingFiles", { count: files.length }), 0);
            try {
            const target = uploadTargetRef.current;
            const basePosition =
                target?.position ||
                screenToCanvas(
                    (containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2,
                    (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2,
                );
            const positions = layoutMultiFilePositions(
                target?.nodeId ? Math.max(0, files.length - 1) : files.length,
                basePosition,
            );

            // When replacing a target node, use the first file as the replacement and create the rest nearby.
            if (target?.nodeId) {
                const [first, ...rest] = files;
                const createdIds: string[] = [target.nodeId];

                // Replace the target node with the first file.
                if (isAudioFile(first)) {
                    const audio = await uploadMediaFile(first, "audio");
                    const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                    setNodes((prev) =>
                        prev.map((node) =>
                            node.id === target.nodeId
                                ? {
                                      ...node,
                                      type: CanvasNodeType.Audio,
                                      title: first.name,
                                      position: { x: node.position.x + node.width / 2 - spec.width / 2, y: node.position.y + node.height / 2 - spec.height / 2 },
                                      width: spec.width,
                                      height: spec.height,
                                      metadata: { ...node.metadata, ...audioMetadata(audio), errorDetails: undefined },
                                  }
                                : node,
                        ),
                    );
                    setSelectedConnectionId(null);
                } else if (first.type.startsWith("video/")) {
                    const video = await uploadMediaFile(first, "video");
                    const nextSize = fitNodeSize(video.width || 1280, video.height || 720, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                    setNodes((prev) =>
                        prev.map((node) =>
                            node.id === target.nodeId
                                ? {
                                      ...node,
                                      type: CanvasNodeType.Video,
                                      title: first.name,
                                      position: { x: node.position.x + node.width / 2 - nextSize.width / 2, y: node.position.y + node.height / 2 - nextSize.height / 2 },
                                      width: nextSize.width,
                                      height: nextSize.height,
                                      metadata: { ...node.metadata, ...videoMetadata(video), errorDetails: undefined },
                                  }
                                : node,
                        ),
                    );
                    setSelectedConnectionId(null);
                } else {
                    const image = await uploadImage(first);
                    const s = fitNodeSize(image.width, image.height);
                    setNodes((prev) =>
                        prev.map((node) =>
                            node.id === target.nodeId
                                ? {
                                      ...node,
                                      type: CanvasNodeType.Image,
                                      title: first.name,
                                      width: s.width,
                                      height: s.height,
                                      metadata: {
                                          ...node.metadata,
                                          ...imageMetadata(image),
                                          errorDetails: undefined,
                                          freeResize: false,
                                          images: undefined,
                                          generationType: undefined,
                                          model: undefined,
                                          size: undefined,
                                          quality: undefined,
                                          count: undefined,
                                          references: undefined,
                                          primaryImageId: undefined,
                                      },
                                  }
                                : node,
                        ),
                    );
                    setSelectedConnectionId(null);
                }

                // Create the remaining files in a grid next to the target node.
                for (let i = 0; i < rest.length; i++) {
                    const f = rest[i];
                    const pos = positions[i] || basePosition;
                    const opts = { openDialog: false as const };
                    if (isAudioFile(f)) {
                        createdIds.push((await createAudioFileNode(f, pos, opts)).id);
                    } else if (f.type.startsWith("video/")) {
                        createdIds.push((await createVideoFileNode(f, pos, opts)).id);
                    } else {
                        createdIds.push((await createImageFileNode(f, pos, opts)).id);
                    }
                }
                setSelectedNodeIds(new Set(createdIds));
                if (rest.length === 0) setDialogNodeId(target.nodeId);
            } else {
                // Without a replacement target, lay files out in a non-overlapping grid.
                const createdIds: string[] = [];
                const batch = files.length > 1;
                for (let i = 0; i < files.length; i++) {
                    const f = files[i];
                    const pos = positions[i] || basePosition;
                    const opts = { openDialog: !batch };
                    if (isAudioFile(f)) {
                        createdIds.push((await createAudioFileNode(f, pos, opts)).id);
                    } else if (f.type.startsWith("video/")) {
                        createdIds.push((await createVideoFileNode(f, pos, opts)).id);
                    } else {
                        createdIds.push((await createImageFileNode(f, pos, opts)).id);
                    }
                }
                if (createdIds.length) setSelectedNodeIds(new Set(createdIds));
            }

            message.success(t("canvas.projectPage.uploadedFiles", { count: files.length }));
            } catch (error) {
                console.error(error);
                message.error(error instanceof Error && error.message ? error.message : t("canvas.projectPage.uploadFailed"));
            } finally {
                hide();
                uploadTargetRef.current = null;
                event.target.value = "";
            }
        },
        [createAudioFileNode, createImageFileNode, createVideoFileNode, message, screenToCanvas, size.height, size.width, t],
    );

    const handleDrop = useCallback(
        async (event: ReactDragEvent<HTMLDivElement>) => {
            event.preventDefault();
            const dropped = Array.from(event.dataTransfer.files);
            const files = dropped.filter(
                (item) => item.type.startsWith("image/") || item.type.startsWith("video/") || isAudioFile(item),
            );
            if (!files.length) {
                if (dropped.length) message.warning(t("canvas.projectPage.unsupportedFiles"));
                return;
            }
            if (files.length < dropped.length) {
                message.warning(t("canvas.projectPage.unsupportedFilesIgnored"));
            }

            const hide = message.loading(t("canvas.projectPage.uploadingFiles", { count: files.length }), 0);
            const basePos = screenToCanvas(event.clientX, event.clientY);
            const positions = layoutMultiFilePositions(files.length, basePos);
            const createdIds: string[] = [];
            const batch = files.length > 1;
            try {
                for (let i = 0; i < files.length; i++) {
                    const f = files[i];
                    const pos = positions[i] || basePos;
                    const opts = { openDialog: !batch };
                    if (isAudioFile(f)) {
                        createdIds.push((await createAudioFileNode(f, pos, opts)).id);
                    } else if (f.type.startsWith("video/")) {
                        createdIds.push((await createVideoFileNode(f, pos, opts)).id);
                    } else {
                        createdIds.push((await createImageFileNode(f, pos, opts)).id);
                    }
                }
                if (createdIds.length) {
                    setSelectedNodeIds(new Set(createdIds));
                    message.success(t("canvas.projectPage.uploadedFiles", { count: createdIds.length }));
                }
            } catch (error) {
                console.error(error);
                message.error(error instanceof Error && error.message ? error.message : t("canvas.projectPage.uploadFailed"));
            } finally {
                hide();
            }
        },
        [createAudioFileNode, createImageFileNode, createVideoFileNode, message, screenToCanvas, t],
    );

    const startTitleEditing = useCallback(() => {
        setTitleDraft(currentProject?.title || t("canvas.projectPage.untitledCanvas"));
        setTitleEditing(true);
    }, [currentProject?.title, t]);

    const finishTitleEditing = useCallback(() => {
        const nextTitle = titleDraft.trim();
        if (nextTitle) renameProject(projectId, nextTitle);
        setTitleEditing(false);
    }, [projectId, renameProject, titleDraft]);

    const preventCanvasContextMenu = useCallback((event: ReactMouseEvent) => {
        if ((event.target as HTMLElement).closest("[data-node-id]")) return;
        event.preventDefault();
        setContextMenu(null);
    }, []);

    const handleGenerateNode = useCallback(
        async (nodeId: string, mode: CanvasNodeGenerationMode, prompt: string, options?: { skipQuotaConfirm?: boolean; model?: string }) => {
            if (!tryBeginNodeGeneration(nodeId)) {
                message.warning(t("canvas.projectPage.nodeBusy"));
                return;
            }
            try {
            const sourceNode = nodesRef.current.find((node) => node.id === nodeId);
            const generationConfig = {
                ...buildGenerationConfig(effectiveConfig, sourceNode, mode),
                ...(options?.model ? { model: options.model } : {}),
                ...(options?.model && mode === "video" ? { videoModel: options.model } : {}),
                ...(options?.model && mode === "image" ? { imageModel: options.model } : {}),
            };
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }

            if ((mode === "image" || mode === "video") && !options?.skipQuotaConfirm) {
                const count =
                    mode === "image"
                        ? getGenerationCount(generationConfig.count)
                        : getGenerationCount(String(sourceNode?.metadata?.count || generationConfig.count || 1));
                const approved = await confirmGenerationQuota({
                    modelValue: generationConfig.model,
                    mode,
                    count,
                    seconds: mode === "video" ? generationConfig.videoSeconds : undefined,
                    resolution: mode === "video" ? generationConfig.vquality : undefined,
                });
                if (!approved) return;
            }

            // useBuiltinPanel.writeBackToSelf reuses built-in generation while writing the result back to the plugin node.
            // Image mode currently supports display-only nodes such as panoramas, with a useBuiltinPanel.promptPrefix.
            const builtinPanel = sourceNode ? getNodeDefinition(sourceNode.type)?.useBuiltinPanel : undefined;
            if (sourceNode && builtinPanel?.writeBackToSelf && builtinPanel.mode === "image") {
                const scene = prompt.trim();
                if (!scene) return;
                const controller = startGenerationRequest(nodeId, nodeId, nodeId);
                setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, prompt: scene, status: NODE_STATUS_LOADING, errorDetails: undefined } } : node)));
                try {
                    const fullPrompt = (builtinPanel.promptPrefix || "") + scene;
                    // Upstream image nodes become references; without them this is text-to-image.
                    const upstreamNodes = connectionsRef.current
                        .filter((conn) => conn.toNodeId === nodeId)
                        .map((conn) => nodesRef.current.find((node) => node.id === conn.fromNodeId))
                        .filter((node): node is CanvasNodeData => Boolean(node));
                    const refs = upstreamNodes.flatMap((up) =>
                        typeof up.metadata?.content === "string" && up.metadata.content && up.type !== sourceNode.type
                            ? [{ id: up.id, name: `${up.title || up.id}.png`, type: up.metadata.mimeType || "image/png", dataUrl: up.metadata.content, storageKey: up.metadata.storageKey }]
                            : [],
                    );
                    const image = refs.length
                        ? await requestEdit({ ...generationConfig, count: "1" }, fullPrompt, refs, undefined, {
                              signal: controller.signal,
                              generationClientId: nodeId,
                              generationSource: "canvas",
                          }).then((items) => items[0])
                        : await requestGeneration({ ...generationConfig, count: "1" }, fullPrompt, {
                              signal: controller.signal,
                              generationClientId: nodeId,
                              generationSource: "canvas",
                          }).then((items) => items[0]);
                    const uploaded = await uploadImage(image.dataUrl);
                    syncCanvasImageGenerationAsset({
                        clientId: nodeId,
                        prompt: fullPrompt,
                        model: generationConfig.model,
                        url: uploaded.url,
                        storageKey: uploaded.storageKey,
                        mimeType: uploaded.mimeType,
                        width: uploaded.width,
                        height: uploaded.height,
                        bytes: uploaded.bytes,
                        config: canvasImageAssetConfigFromAi(generationConfig, {
                            mode: refs.length ? "edit" : "generation",
                            images: referenceImageHttpUrls(refs),
                            count: 1,
                        }),
                    });
                    setNodes((prev) =>
                        prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, ...imageMetadata(uploaded), prompt: scene, model: generationConfig.model, status: NODE_STATUS_SUCCESS, errorDetails: undefined } } : node)),
                    );
                    setDialogNodeId(null);
                } catch (error) {
                    if (!isGenerationCanceled(error)) {
                        const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                        message.error(errorDetails);
                        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails } } : node)));
                    }
                } finally {
                    finishGenerationRequest(nodeId, controller);
                }
                return;
            }

            const runController = startGenerationRequest(nodeId, nodeId, nodeId);
            const sourceTextContent = sourceNode?.type === CanvasNodeType.Text ? sourceNode.metadata?.content?.trim() || "" : "";
            const editingTextNode = mode === "text" && Boolean(sourceTextContent);
            const generationContext = await hydrateNodeGenerationContext(
                buildNodeGenerationContext(
                    nodeId,
                    nodesRef.current,
                    connectionsRef.current,
                    editingTextNode ? t("canvas.projectPage.editTextPrompt", { source: sourceTextContent, prompt }) : prompt,
                    // Video: keep the typed prompt as-is when the user already wrote one.
                    // Connected text nodes used to be appended blindly and polluted the scene text.
                    {
                        appendUpstreamText: mode !== "video" || !prompt.trim(),
                        // Image/video: include the source node itself when it already has media,
                        // so edit/animate can keep the current asset and still attach connected/@ refs.
                        includeSourceMedia: mode === "video" || mode === "image",
                    },
                ),
            );
            let effectivePrompt = generationContext.prompt.trim();
            if (mode === "video" && !effectivePrompt) {
                if (generationContext.imageCount) effectivePrompt = t("canvas.videoOps.defaultAnimatePrompt");
                else if (generationContext.videoCount || generationContext.audioCount) effectivePrompt = t("canvas.videoOps.defaultReferencePrompt");
            }
            if (runController.signal.aborted) {
                finishGenerationRequest(nodeId, runController);
                return;
            }
            const markSourceStatus = sourceNode?.type !== CanvasNodeType.Image && !editingTextNode;
            if (!effectivePrompt && (mode === "text" || mode === "audio")) {
                finishGenerationRequest(nodeId, runController);
                return;
            }
            if (
                mode === "video" &&
                !effectivePrompt &&
                !generationContext.referenceImages.length &&
                !generationContext.referenceVideos.length &&
                !generationContext.referenceAudios.length
            ) {
                finishGenerationRequest(nodeId, runController);
                message.warning(t("canvas.projectPage.retryPromptMissing"));
                return;
            }
            let pendingChildIds: string[] = [];
            if (markSourceStatus) setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, ...(node.type === CanvasNodeType.Config ? {} : { prompt }), status: NODE_STATUS_LOADING, errorDetails: undefined } } : node)));

            try {
                if (mode === "image") {
                    const count = getGenerationCount(generationConfig.count);
                    const isConfigNode = sourceNode?.type === CanvasNodeType.Config;
                    const isImageNode = sourceNode?.type === CanvasNodeType.Image;
                    const isEmptyImageNode = isImageNode && !sourceNode?.metadata?.content;
                    // Connected/@ image refs plus the source image itself (via includeSourceMedia).
                    const referenceImages = generationContext.referenceImages;
                    const generationType = referenceImages.length ? ("edit" as const) : ("generation" as const);
                    const generationMetadata = buildImageGenerationMetadata(generationType, generationConfig, count, referenceImages);
                    const parentConfig = NODE_DEFAULT_SIZE[isConfigNode ? CanvasNodeType.Config : isImageNode ? CanvasNodeType.Image : CanvasNodeType.Text];
                    const imageConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
                    const loadingSize =
                        nodeSizeFromRatio(generationConfig.size, imageConfig.width, imageConfig.height) || imageConfig;
                    const parentPosition = sourceNode?.position || { x: 0, y: 0 };
                    const rootId = isEmptyImageNode ? nodeId : nanoid();
                    const imageIds = Array.from({ length: count }, () => nanoid());
                    pendingChildIds = [rootId];
                    const rootNode: CanvasNodeData = {
                        id: rootId,
                        type: CanvasNodeType.Image,
                        title: effectivePrompt.slice(0, 32) || "Generated Image",
                        position: {
                            x: isEmptyImageNode ? parentPosition.x : parentPosition.x + parentConfig.width + 96,
                            y: parentPosition.y + parentConfig.height / 2 - loadingSize.height / 2,
                        },
                        width: isEmptyImageNode ? sourceNode?.width || loadingSize.width : loadingSize.width,
                        height: isEmptyImageNode ? sourceNode?.height || loadingSize.height : loadingSize.height,
                        metadata: {
                            prompt: effectivePrompt,
                            status: NODE_STATUS_LOADING,
                            images: imageIds.map((id) => ({ id, status: NODE_STATUS_LOADING, content: "", storageKey: "", naturalWidth: 0, naturalHeight: 0, bytes: 0, mimeType: "" })),
                            ...generationMetadata,
                        },
                    };

                    setNodes((prev) => [
                        ...prev.map((node) =>
                            node.id === nodeId
                                ? isConfigNode
                                    ? {
                                          ...node,
                                          metadata: { ...node.metadata, status: NODE_STATUS_LOADING, errorDetails: undefined },
                                      }
                                    : isEmptyImageNode
                                      ? {
                                            ...node,
                                            position: rootNode.position,
                                            width: rootNode.width,
                                            height: rootNode.height,
                                            title: rootNode.title,
                                            metadata: { ...node.metadata, ...rootNode.metadata, errorDetails: undefined },
                                        }
                                      : isImageNode
                                        ? {
                                              ...node,
                                              metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS, errorDetails: undefined },
                                          }
                                        : {
                                              ...node,
                                              type: CanvasNodeType.Text,
                                              title: prompt.slice(0, 32) || "Prompt",
                                              width: parentConfig.width,
                                              height: parentConfig.height,
                                              metadata: { ...node.metadata, content: prompt, prompt, status: NODE_STATUS_SUCCESS, fontSize: 14, errorDetails: undefined },
                                          }
                                : node,
                        ),
                        ...(isEmptyImageNode ? [] : [rootNode]),
                    ]);
                    if (!isEmptyImageNode) {
                        const spawned = buildSpawnedResultConnections({
                            sourceNodeId: nodeId,
                            childNodeId: rootId,
                            sourceNode,
                            nodes: nodesRef.current,
                            connections: connectionsRef.current,
                        });
                        if (spawned.length) setConnections((prev) => [...prev, ...spawned]);
                    }
                    setSelectedNodeIds(new Set([nodeId]));
                    setSelectedConnectionId(null);
                    setDialogNodeId(nodeId);

                    const controller = rootId === nodeId ? runController : startGenerationRequest(rootId, nodeId, nodeId, runController);
                    let hasSuccess = false;
                    let hasFailure = false;
                    let firstError = "";
                    let usedAnyServerJob = false;
                    await Promise.all(
                        imageIds.map(async (imageId) => {
                            try {
                                const { uploaded, usedServerJob } = await generateCanvasImage({
                                    clientId: imageId,
                                    config: { ...generationConfig, count: "1" },
                                    prompt: effectivePrompt,
                                    mode: generationType,
                                    references: referenceImages,
                                    signal: controller.signal,
                                    onServerJobStarted: () => {
                                        usedAnyServerJob = true;
                                        setNodes((prev) =>
                                            prev.map((node) =>
                                                node.id === rootId
                                                    ? { ...node, metadata: { ...node.metadata, imageJobRecoverable: true } }
                                                    : node,
                                            ),
                                        );
                                    },
                                });
                                if (usedServerJob) usedAnyServerJob = true;
                                const imageSize = imageNodeSizeFromUpload(
                                    uploaded.width,
                                    uploaded.height,
                                    generationConfig.size,
                                    imageConfig.width,
                                    imageConfig.height,
                                );
                                const item: CanvasNodeImage = { id: imageId, status: NODE_STATUS_SUCCESS, content: uploaded.url, storageKey: uploaded.storageKey, naturalWidth: uploaded.width, naturalHeight: uploaded.height, bytes: uploaded.bytes, mimeType: uploaded.mimeType };
                                syncCanvasImageGenerationAsset({
                                    clientId: imageId,
                                    prompt: effectivePrompt,
                                    model: generationConfig.imageModel || generationConfig.model,
                                    url: uploaded.url,
                                    storageKey: uploaded.storageKey,
                                    mimeType: uploaded.mimeType,
                                    width: uploaded.width,
                                    height: uploaded.height,
                                    bytes: uploaded.bytes,
                                    config: canvasImageAssetConfigFromAi(generationConfig, {
                                        mode: generationType,
                                        images: referenceImageHttpUrls(referenceImages),
                                        count: 1,
                                    }),
                                });
                                setNodes((prev) =>
                                    prev.map((node) => {
                                        if (node.id !== rootId) return node;
                                        const images = node.metadata?.images?.map((image) => (image.id === imageId ? item : image)) || [];
                                        if (node.metadata?.primaryImageId) return { ...node, metadata: { ...node.metadata, images } };
                                        const center = { x: node.position.x + node.width / 2, y: node.position.y + node.height / 2 };
                                        return {
                                            ...node,
                                            position: { x: center.x - imageSize.width / 2, y: center.y - imageSize.height / 2 },
                                            ...imageSize,
                                            metadata: {
                                                ...node.metadata,
                                                content: item.content,
                                                storageKey: item.storageKey,
                                                naturalWidth: item.naturalWidth,
                                                naturalHeight: item.naturalHeight,
                                                bytes: item.bytes,
                                                mimeType: item.mimeType,
                                                images,
                                                primaryImageId: imageId,
                                            },
                                        };
                                    }),
                                );
                                hasSuccess = true;
                                if (isConfigNode) setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS, errorDetails: undefined } } : node)));
                                return true;
                            } catch (error) {
                                if (isGenerationCanceled(error)) return false;
                                const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                                if (!firstError) firstError = errorDetails;
                                hasFailure = true;
                                setNodes((prev) => prev.map((node) => (node.id === rootId ? { ...node, metadata: { ...node.metadata, images: node.metadata?.images?.map((image) => (image.id === imageId ? { ...image, status: NODE_STATUS_ERROR, errorDetails } : image)) } } : node)));
                            }
                            return false;
                        }),
                    );
                    setNodes((prev) =>
                        prev.map((node) =>
                            node.id === rootId ? { ...node, metadata: { ...node.metadata, imageJobRecoverable: usedAnyServerJob } } : node,
                        ),
                    );
                    if (rootId !== nodeId) finishGenerationRequest(rootId, controller);
                    if (controller.signal.aborted) {
                        setNodes((prev) => prev.map((node) => (node.id === nodeId && isConfigNode && node.metadata?.status === NODE_STATUS_LOADING ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_IDLE, errorDetails: undefined } } : node)));
                        return;
                    }
                    if (hasFailure) {
                        message.error(hasSuccess ? t("canvas.projectPage.partialFailed") : firstError || t("canvas.projectPage.generationFailed"));
                    }
                    setNodes((prev) =>
                        prev.map((node) =>
                            node.id === nodeId && isConfigNode
                                ? { ...node, metadata: { ...node.metadata, status: hasSuccess ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR, errorDetails: hasSuccess ? undefined : t("canvas.projectPage.generationFailed") } }
                                : node.id === rootId
                                  ? { ...node, metadata: { ...node.metadata, status: hasSuccess ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR, errorDetails: hasSuccess ? undefined : t("canvas.projectPage.allFailed") } }
                                    : node,
                        ),
                    );
                    return;
                }

                if (mode === "video") {
                    const spec = nodeSizeFromRatio(generationConfig.size, NODE_DEFAULT_SIZE[CanvasNodeType.Video].width, NODE_DEFAULT_SIZE[CanvasNodeType.Video].height) || NODE_DEFAULT_SIZE[CanvasNodeType.Video];
                    const isEmptyVideoNode = sourceNode?.type === CanvasNodeType.Video && !sourceNode.metadata?.content;
                    const videoId = isEmptyVideoNode ? nodeId : nanoid();
                    const parent = sourceNode?.position || { x: 0, y: 0 };
                    const videoNode: CanvasNodeData = {
                        id: videoId,
                        type: CanvasNodeType.Video,
                        title: effectivePrompt.slice(0, 32) || "Generated Video",
                        position: isEmptyVideoNode ? sourceNode.position : { x: parent.x + (sourceNode?.width || spec.width) + 96, y: parent.y },
                        width: isEmptyVideoNode ? sourceNode.width : spec.width,
                        height: isEmptyVideoNode ? sourceNode.height : spec.height,
                        metadata: {
                            prompt: effectivePrompt,
                            status: NODE_STATUS_LOADING,
                            model: generationConfig.model,
                            size: generationConfig.size,
                            seconds: generationConfig.videoSeconds,
                            vquality: generationConfig.vquality,
                            generateAudio: generationConfig.videoGenerateAudio,
                            watermark: generationConfig.videoWatermark,
                            references: generationReferenceUrls(generationContext),
                        },
                    };
                    pendingChildIds = [videoId];
                    setNodes((prev) =>
                        isEmptyVideoNode
                            ? prev.map((node) => (node.id === nodeId ? { ...node, ...videoNode } : node))
                            : [...prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS } } : node)), videoNode],
                    );
                    if (!isEmptyVideoNode) {
                        const spawned = buildSpawnedResultConnections({
                            sourceNodeId: nodeId,
                            childNodeId: videoId,
                            sourceNode,
                            nodes: nodesRef.current,
                            connections: connectionsRef.current,
                        });
                        if (spawned.length) setConnections((prev) => [...prev, ...spawned]);
                    }
                    const controller = startGenerationRequest(videoId, nodeId, nodeId, runController);
                    try {
                        const task = await createVideoGenerationTask(
                            generationConfig,
                            effectivePrompt,
                            {
                                images: generationContext.referenceImages,
                                videos: generationContext.referenceVideos,
                                audios: generationContext.referenceAudios,
                            },
                            { signal: controller.signal },
                        );
                        const ignoreResultUrls = generationReferenceUrls(generationContext);
                        const videoAssetConfig = canvasVideoAssetConfigFromAi(generationConfig, {
                            images: mediaRefHttpUrls(generationContext.referenceImages),
                            videos: mediaRefHttpUrls(generationContext.referenceVideos),
                            audios: mediaRefHttpUrls(generationContext.referenceAudios),
                        });
                        setNodes((prev) =>
                            prev.map((node) =>
                                node.id === videoId
                                    ? {
                                          ...node,
                                          metadata: {
                                              ...node.metadata,
                                              videoTaskId: task.id,
                                              videoTaskProvider: task.provider,
                                              videoTaskModel: task.model,
                                              references: mergeReferenceUrlLists(node.metadata?.references, task.submittedReferenceUrls, ignoreResultUrls),
                                          },
                                      }
                                    : node,
                            ),
                        );
                        void syncCanvasVideoGenerationAsset({
                            clientId: videoId,
                            prompt: effectivePrompt,
                            model: generationConfig.model,
                            taskId: task.id, attemptId: task.attemptId,
                            status: "pending",
                            excludeUrls: mergeReferenceUrlLists(ignoreResultUrls, task.submittedReferenceUrls),
                            config: { ...videoAssetConfig, task_provider: task.provider },
                        });
                        const video = await storeGeneratedVideo(
                            await waitForVideoGenerationTask(
                                generationConfig,
                                task,
                                videoWaitOptions(controller.signal, (progress) => {
                                    setNodes((prev) =>
                                        prev.map((node) =>
                                            node.id === videoId
                                                ? { ...node, metadata: { ...node.metadata, generationProgress: progress } }
                                                : node,
                                        ),
                                    );
                                }, ignoreResultUrls),
                            ),
                            {
                                onRemirrored: applyRemirroredCanvasVideo(videoId, {
                                    prompt: effectivePrompt,
                                    model: generationConfig.model,
                                    taskId: task.id,
                                    attemptId: task.attemptId,
                                    excludeUrls: mergeReferenceUrlLists(ignoreResultUrls, task.submittedReferenceUrls),
                                    config: { ...videoAssetConfig, task_provider: task.provider },
                                }),
                            },
                        );
                        const videoSize = fitNodeSize(video.width || spec.width, video.height || spec.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                        await syncCanvasVideoGenerationAsset({
                            clientId: videoId,
                            prompt: effectivePrompt,
                            model: generationConfig.model,
                            taskId: task.id, attemptId: task.attemptId,
                            url: video.url,
                            storageKey: video.storageKey,
                            mimeType: video.mimeType,
                            width: video.width,
                            height: video.height,
                            bytes: video.bytes,
                            excludeUrls: mergeReferenceUrlLists(ignoreResultUrls, task.submittedReferenceUrls),
                            config: { ...videoAssetConfig, task_provider: task.provider },
                        });
                        setNodes((prev) =>
                            prev.map((node) =>
                                node.id === videoId
                                    ? {
                                          ...node,
                                          width: videoSize.width,
                                          height: videoSize.height,
                                          position: { x: node.position.x + node.width / 2 - videoSize.width / 2, y: node.position.y + node.height / 2 - videoSize.height / 2 },
                                          metadata: {
                                              ...node.metadata,
                                              ...videoMetadata(video),
                                              generationProgress: undefined,
                                              prompt: effectivePrompt,
                                              model: generationConfig.model,
                                              size: generationConfig.size,
                                              seconds: generationConfig.videoSeconds,
                                              vquality: generationConfig.vquality,
                                              generateAudio: generationConfig.videoGenerateAudio,
                                              watermark: generationConfig.videoWatermark,
                                              references: mergeReferenceUrlLists(ignoreResultUrls, task.submittedReferenceUrls),
                                              videoTaskId: task.id,
                                              videoTaskProvider: task.provider,
                                              videoTaskModel: task.model,
                                              errorDetails: undefined,
                                          },
                                      }
                                    : node,
                            ),
                        );
                    } finally {
                        finishGenerationRequest(videoId, controller);
                    }
                    return;
                }

                if (mode === "audio") {
                    const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                    const isEmptyAudioNode = sourceNode?.type === CanvasNodeType.Audio && !sourceNode.metadata?.content;
                    const audioId = isEmptyAudioNode ? nodeId : nanoid();
                    const parent = sourceNode?.position || { x: 0, y: 0 };
                    const audioNode: CanvasNodeData = {
                        id: audioId,
                        type: CanvasNodeType.Audio,
                        title: effectivePrompt.slice(0, 32) || "Generated Audio",
                        position: isEmptyAudioNode ? sourceNode.position : { x: parent.x + (sourceNode?.width || spec.width) + 96, y: parent.y + ((sourceNode?.height || spec.height) - spec.height) / 2 },
                        width: isEmptyAudioNode ? sourceNode.width : spec.width,
                        height: isEmptyAudioNode ? sourceNode.height : spec.height,
                        metadata: { prompt: effectivePrompt, status: NODE_STATUS_LOADING, ...buildAudioGenerationMetadata(generationConfig) },
                    };
                    pendingChildIds = [audioId];
                    setNodes((prev) =>
                        isEmptyAudioNode
                            ? prev.map((node) => (node.id === nodeId ? { ...node, ...audioNode } : node))
                            : [...prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS } } : node)), audioNode],
                    );
                    if (!isEmptyAudioNode) {
                        const spawned = buildSpawnedResultConnections({
                            sourceNodeId: nodeId,
                            childNodeId: audioId,
                            sourceNode,
                            nodes: nodesRef.current,
                            connections: connectionsRef.current,
                        });
                        if (spawned.length) setConnections((prev) => [...prev, ...spawned]);
                    }
                    const controller = startGenerationRequest(audioId, nodeId, nodeId, runController);
                    try {
                        const audio = await storeGeneratedAudio(await requestAudioGeneration(generationConfig, effectivePrompt, { signal: controller.signal }), generationConfig.audioFormat);
                        setNodes((prev) => prev.map((node) => (node.id === audioId ? { ...node, metadata: { ...node.metadata, ...audioMetadata(audio), prompt: effectivePrompt, ...buildAudioGenerationMetadata(generationConfig) } } : node)));
                    } finally {
                        finishGenerationRequest(audioId, controller);
                    }
                    return;
                }

                let streamed = "";
                const isConfigNode = sourceNode?.type === CanvasNodeType.Config;
                const textCount = getGenerationCount(String(sourceNode?.metadata?.textCount || 1));
                const parentConfig = NODE_DEFAULT_SIZE[isConfigNode ? CanvasNodeType.Config : CanvasNodeType.Text];
                const textConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Text];
                const parentPosition = sourceNode?.position || { x: 0, y: 0 };
                const childIds = isConfigNode || editingTextNode || textCount > 1 ? Array.from({ length: textCount }, () => nanoid()) : [];
                pendingChildIds = childIds;
                if (childIds.length) {
                    const childNodes: CanvasNodeData[] = childIds.map((id, index) => ({
                        id,
                        type: CanvasNodeType.Text,
                        title: effectivePrompt.slice(0, 32) || "Generated Text",
                        position: {
                            x: parentPosition.x + parentConfig.width + 96,
                            y: parentPosition.y + parentConfig.height / 2 - textConfig.height / 2 + (index - (textCount - 1) / 2) * (textConfig.height + 36),
                        },
                        width: textConfig.width,
                        height: textConfig.height,
                        metadata: { prompt: effectivePrompt, status: NODE_STATUS_LOADING, fontSize: 14, model: generationConfig.model, reasoningEffort: generationConfig.reasoningEffort },
                    }));
                    setNodes((prev) => [...prev.map((node) => (node.id === nodeId && isConfigNode ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_LOADING, errorDetails: undefined } } : node)), ...childNodes]);
                    setConnections((prev) => [...prev, ...childIds.map((childId) => ({ id: nanoid(), fromNodeId: nodeId, toNodeId: childId }))]);
                }

                const controller = runController;
                const textTargetIds = childIds.length ? childIds : [nodeId];
                textTargetIds.forEach((targetNodeId) => startGenerationRequest(targetNodeId, nodeId, nodeId, controller));
                const answers = await Promise.all(
                    textTargetIds.map((targetNodeId) => {
                        let localStreamed = "";
                        return requestImageQuestion(
                            generationConfig,
                            buildNodeResponseMessages({ ...generationContext, prompt: effectivePrompt }),
                            (text) => {
                                localStreamed = text;
                                streamed = text;
                                if (isConfigNode) return;
                                setNodes((prev) => prev.map((node) => (node.id === targetNodeId ? { ...node, type: CanvasNodeType.Text, metadata: { ...node.metadata, content: text, status: NODE_STATUS_LOADING } } : node)));
                            },
                            { signal: controller.signal },
                        )
                            .then((answer) => ({ nodeId: targetNodeId, content: answer || localStreamed }))
                            .finally(() => finishGenerationRequest(targetNodeId, controller));
                    }),
                );
                if (controller.signal.aborted) return;
                const answerByNodeId = new Map(answers.map((item) => [item.nodeId, item.content]));
                setNodes((prev) =>
                    prev.map((node) =>
                        childIds.includes(node.id)
                            ? { ...node, metadata: { ...node.metadata, content: answerByNodeId.get(node.id) || streamed, status: NODE_STATUS_SUCCESS } }
                            : node.id === nodeId && isConfigNode
                              ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS } }
                              : node.id === nodeId && !editingTextNode
                                ? {
                                      ...node,
                                      type: CanvasNodeType.Text,
                                      title: prompt.slice(0, 32) || "Generated Text",
                                      metadata: { ...node.metadata, content: answerByNodeId.get(node.id) || streamed, model: generationConfig.model, reasoningEffort: generationConfig.reasoningEffort, status: NODE_STATUS_SUCCESS },
                                  }
                                : node,
                    ),
                );
            } catch (error) {
                if (isGenerationCanceled(error)) return;
                const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                message.error(errorDetails);
                setNodes((prev) =>
                    prev.map((node) => {
                        if (!(node.id === nodeId || pendingChildIds.includes(node.id))) return node;
                        if (node.id === nodeId && !markSourceStatus) return node;
                        const taskId = node.metadata?.videoTaskId;
                        const details =
                            taskId && (node.type === CanvasNodeType.Video || mode === "video")
                                ? `${errorDetails}\n${t("canvas.projectPage.videoTaskId", { id: taskId })}`
                                : errorDetails;
                        if (taskId && (node.type === CanvasNodeType.Video || mode === "video")) {
                            void syncCanvasVideoGenerationAsset({
                                clientId: node.id,
                                prompt: node.metadata?.prompt || effectivePrompt,
                                model: node.metadata?.model || generationConfig.model,
                                taskId,
                                status: "failed",
                                error: errorDetails,
                            });
                        }
                        return { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails: details } };
                    }),
                );
            } finally {
                finishGenerationRequest(nodeId, runController);
            }
            } finally {
                markNodeIdle(nodeId);
            }
        },
        [confirmGenerationQuota, effectiveConfig, finishGenerationRequest, isAiConfigReady, markNodeIdle, message, openConfigDialog, startGenerationRequest, t, tryBeginNodeGeneration],
    );
    useEffect(() => {
        generateNodeRef.current = handleGenerateNode;
    }, [handleGenerateNode]);

    const handleRetryNode = useCallback(
        async (node: CanvasNodeData, imageId?: string) => {
            if (!tryBeginNodeGeneration(node.id)) {
                message.warning(t("canvas.projectPage.nodeBusy"));
                return;
            }
            try {
            const sourceNode = findRetrySourceNode(node.id, nodesRef.current, connectionsRef.current) || node;
            const savedImageMetadata = node.type === CanvasNodeType.Image ? node.metadata : undefined;
            const hasSavedImageMetadata = Boolean(savedImageMetadata?.generationType);
            const generationConfig =
                hasSavedImageMetadata && savedImageMetadata
                    ? {
                          ...effectiveConfig,
                          model: savedImageMetadata.model || effectiveConfig.imageModel || effectiveConfig.model,
                          quality: savedImageMetadata.quality || effectiveConfig.quality,
                          size: savedImageMetadata.size || effectiveConfig.size,
                          background: savedImageMetadata.background ?? effectiveConfig.background,
                          count: "1",
                      }
                    : { ...buildGenerationConfig(effectiveConfig, sourceNode, node.type === CanvasNodeType.Text ? "text" : node.type === CanvasNodeType.Video ? "video" : node.type === CanvasNodeType.Audio ? "audio" : "image"), count: "1" };
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }

            if (node.type === CanvasNodeType.Image || node.type === CanvasNodeType.Video) {
                const approved = await confirmGenerationQuota({
                    modelValue: generationConfig.model,
                    mode: node.type === CanvasNodeType.Video ? "video" : "image",
                    count: 1,
                    seconds: node.type === CanvasNodeType.Video ? generationConfig.videoSeconds : undefined,
                    resolution: node.type === CanvasNodeType.Video ? generationConfig.vquality : undefined,
                });
                if (!approved) return;
            }

            const retryPromptSeed =
                sourceNode.metadata?.composerContent?.trim() ||
                sourceNode.metadata?.prompt?.trim() ||
                node.metadata?.prompt?.trim() ||
                "";
            const context = hasSavedImageMetadata
                ? null
                : await hydrateNodeGenerationContext(
                      buildNodeGenerationContext(sourceNode.id, nodesRef.current, connectionsRef.current, retryPromptSeed, {
                          appendUpstreamText: node.type !== CanvasNodeType.Video || !retryPromptSeed,
                          includeSourceMedia: node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Image,
                      }),
                  );
            const prompt = (savedImageMetadata?.prompt || context?.prompt || node.metadata?.prompt || "").trim();
            if (!prompt && node.type !== CanvasNodeType.Video) {
                message.warning(t("canvas.projectPage.retryPromptMissing"));
                return;
            }
            if (
                node.type === CanvasNodeType.Video &&
                !prompt &&
                !(context?.referenceImages.length || context?.referenceVideos.length || context?.referenceAudios.length)
            ) {
                message.warning(t("canvas.projectPage.retryPromptMissing"));
                return;
            }
            const generationType = savedImageMetadata?.generationType;
            const useReferenceImages = generationType ? generationType === "edit" : Boolean(context?.referenceImages.length);
            const retryReferenceImages =
                hasSavedImageMetadata && savedImageMetadata ? await resolveMetadataReferences(savedImageMetadata) : useReferenceImages ? (context?.referenceImages.length ? context.referenceImages : sourceNodeReferenceImages(sourceNode)) : [];
            if (useReferenceImages && !retryReferenceImages) {
                message.error(t("canvas.projectPage.referenceMissing"));
                setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, status: item.metadata?.content ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR, errorDetails: item.metadata?.content ? undefined : t("canvas.projectPage.referenceMissing"), images: item.metadata?.images?.map((image) => (image.id === imageId ? { ...image, status: NODE_STATUS_ERROR, errorDetails: t("canvas.projectPage.referenceMissing") } : image)) } } : item)));
                return;
            }
            const retryImages = retryReferenceImages || [];
            let retryPrompt = prompt;
            if (node.type === CanvasNodeType.Video && !retryPrompt) {
                if (retryImages.length) retryPrompt = t("canvas.videoOps.defaultAnimatePrompt");
                else if (context?.referenceVideos.length || context?.referenceAudios.length) retryPrompt = t("canvas.videoOps.defaultReferencePrompt");
            }

            setNodes((prev) =>
                prev.map((item) =>
                    item.id === node.id
                        ? {
                              ...item,
                              metadata: {
                                  ...item.metadata,
                                  status: NODE_STATUS_LOADING,
                                  errorDetails: undefined,
                                  images: item.metadata?.images?.map((image) =>
                                      image.id === imageId ? { ...image, status: NODE_STATUS_LOADING, errorDetails: undefined } : image,
                                  ),
                              },
                          }
                        : item,
                ),
            );
            const controller = startGenerationRequest(node.id, sourceNode.id, node.id);

            try {
                if (node.type === CanvasNodeType.Text) {
                    if (!context) return;
                    let streamed = "";
                    const answer = await requestImageQuestion(
                        generationConfig,
                        buildNodeResponseMessages({ ...context, prompt }),
                        (text) => {
                            streamed = text;
                            setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, type: CanvasNodeType.Text, metadata: { ...item.metadata, content: text, status: NODE_STATUS_LOADING } } : item)));
                        },
                        { signal: controller.signal },
                    );
                    setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, type: CanvasNodeType.Text, metadata: { ...item.metadata, content: answer || streamed, prompt, status: NODE_STATUS_SUCCESS } } : item)));
                    return;
                }
                if (node.type === CanvasNodeType.Video) {
                    const task = await createVideoGenerationTask(
                        generationConfig,
                        retryPrompt,
                        {
                            images: retryImages,
                            videos: context?.referenceVideos || [],
                            audios: context?.referenceAudios || [],
                        },
                        { signal: controller.signal },
                    );
                    const ignoreResultUrls = context ? generationReferenceUrls(context) : [];
                    const videoAssetConfig = canvasVideoAssetConfigFromAi(generationConfig, {
                        images: mediaRefHttpUrls(retryImages),
                        videos: mediaRefHttpUrls(context?.referenceVideos),
                        audios: mediaRefHttpUrls(context?.referenceAudios),
                    });
                    setNodes((prev) =>
                        prev.map((item) =>
                            item.id === node.id
                                ? {
                                      ...item,
                                      metadata: {
                                          ...item.metadata,
                                          videoTaskId: task.id,
                                          videoTaskProvider: task.provider,
                                          videoTaskModel: task.model,
                                          references: mergeReferenceUrlLists(item.metadata?.references, task.submittedReferenceUrls, ignoreResultUrls),
                                      },
                                  }
                                : item,
                        ),
                    );
                    void syncCanvasVideoGenerationAsset({
                        clientId: node.id,
                        prompt: retryPrompt,
                        model: generationConfig.model,
                        taskId: task.id, attemptId: task.attemptId,
                        status: "pending",
                        excludeUrls: mergeReferenceUrlLists(ignoreResultUrls, task.submittedReferenceUrls),
                        config: { ...videoAssetConfig, task_provider: task.provider },
                    });
                    const video = await storeGeneratedVideo(
                        await waitForVideoGenerationTask(
                            generationConfig,
                            task,
                            videoWaitOptions(controller.signal, (progress) => {
                                setNodes((prev) =>
                                    prev.map((item) =>
                                        item.id === node.id
                                            ? { ...item, metadata: { ...item.metadata, generationProgress: progress } }
                                            : item,
                                    ),
                                );
                            }, ignoreResultUrls),
                        ),
                        {
                            onRemirrored: applyRemirroredCanvasVideo(node.id, {
                                prompt,
                                model: generationConfig.model,
                                taskId: task.id,
                                attemptId: task.attemptId,
                                excludeUrls: mergeReferenceUrlLists(ignoreResultUrls, task.submittedReferenceUrls),
                                config: { ...videoAssetConfig, task_provider: task.provider },
                            }),
                        },
                    );
                    const videoSize = fitNodeSize(video.width || node.width, video.height || node.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                    await syncCanvasVideoGenerationAsset({
                        clientId: node.id,
                        prompt,
                        model: generationConfig.model,
                        taskId: task.id, attemptId: task.attemptId,
                        url: video.url,
                        storageKey: video.storageKey,
                        mimeType: video.mimeType,
                        width: video.width,
                        height: video.height,
                        bytes: video.bytes,
                        excludeUrls: mergeReferenceUrlLists(ignoreResultUrls, task.submittedReferenceUrls),
                        config: { ...videoAssetConfig, task_provider: task.provider },
                    });
                    setNodes((prev) =>
                        prev.map((item) =>
                            item.id === node.id
                                ? {
                                      ...item,
                                      width: videoSize.width,
                                      height: videoSize.height,
                                      position: { x: item.position.x + item.width / 2 - videoSize.width / 2, y: item.position.y + item.height / 2 - videoSize.height / 2 },
                                      metadata: {
                                          ...item.metadata,
                                          ...videoMetadata(video),
                                          generationProgress: undefined,
                                          prompt,
                                          model: generationConfig.model,
                                          size: generationConfig.size,
                                          seconds: generationConfig.videoSeconds,
                                          vquality: generationConfig.vquality,
                                          generateAudio: generationConfig.videoGenerateAudio,
                                          watermark: generationConfig.videoWatermark,
                                          videoTaskId: task.id,
                                          videoTaskProvider: task.provider,
                                          videoTaskModel: task.model,
                                          errorDetails: undefined,
                                      },
                                  }
                                : item,
                        ),
                    );
                    return;
                }
                if (node.type === CanvasNodeType.Audio) {
                    const audio = await storeGeneratedAudio(await requestAudioGeneration(generationConfig, prompt, { signal: controller.signal }), generationConfig.audioFormat);
                    setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, ...audioMetadata(audio), prompt, ...buildAudioGenerationMetadata(generationConfig) } } : item)));
                    return;
                }

                const retryClientId = imageId || node.metadata?.primaryImageId || nanoid();
                const { uploaded: uploadedImage, usedServerJob } = await generateCanvasImage({
                    clientId: retryClientId,
                    config: generationConfig,
                    prompt,
                    mode: useReferenceImages ? "edit" : "generation",
                    references: retryImages,
                    signal: controller.signal,
                    onServerJobStarted: () => {
                        setNodes((prev) =>
                            prev.map((item) =>
                                item.id === node.id ? { ...item, metadata: { ...item.metadata, imageJobRecoverable: true } } : item,
                            ),
                        );
                    },
                });
                const imageConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
                const retryImage: CanvasNodeImage = {
                    id: retryClientId,
                    status: NODE_STATUS_SUCCESS,
                    content: uploadedImage.url,
                    storageKey: uploadedImage.storageKey,
                    naturalWidth: uploadedImage.width,
                    naturalHeight: uploadedImage.height,
                    bytes: uploadedImage.bytes,
                    mimeType: uploadedImage.mimeType,
                };
                syncCanvasImageGenerationAsset({
                    clientId: retryImage.id,
                    prompt,
                    model: generationConfig.imageModel || generationConfig.model,
                    url: uploadedImage.url,
                    storageKey: uploadedImage.storageKey,
                    mimeType: uploadedImage.mimeType,
                    width: uploadedImage.width,
                    height: uploadedImage.height,
                    bytes: uploadedImage.bytes,
                    config: canvasImageAssetConfigFromAi(generationConfig, {
                        mode: useReferenceImages ? "edit" : "generation",
                        images: referenceImageHttpUrls(retryImages),
                        count: 1,
                    }),
                });
                const generationMetadata = savedImageMetadata?.generationType
                    ? {
                          generationType: savedImageMetadata.generationType,
                          model: generationConfig.model,
                          size: generationConfig.size,
                          quality: generationConfig.quality,
                          ...(generationConfig.background ? { background: generationConfig.background } : {}),
                          count: savedImageMetadata.count || 1,
                          references: savedImageMetadata.references,
                      }
                    : buildImageGenerationMetadata(useReferenceImages ? "edit" : "generation", generationConfig, 1, retryImages);
                setNodes((prev) =>
                    prev.map((item) => {
                        if (item.id !== node.id) return item;
                        const makePrimary = !imageId || !item.metadata?.content;
                        const edge = imageId ? Math.max(item.width, item.height) : 0;
                        const imageSize =
                            imageId && item.metadata?.freeResize
                                ? { width: item.width, height: item.height }
                                : imageId
                                  ? imageNodeSizeFromUpload(uploadedImage.width, uploadedImage.height, generationConfig.size, edge, edge)
                                  : imageNodeSizeFromUpload(
                                        uploadedImage.width,
                                        uploadedImage.height,
                                        generationConfig.size,
                                        imageConfig.width,
                                        imageConfig.height,
                                    );
                        return {
                            ...item,
                            type: CanvasNodeType.Image,
                            ...(makePrimary ? { width: imageSize.width, height: imageSize.height, ...(imageId ? { position: { x: item.position.x + item.width / 2 - imageSize.width / 2, y: item.position.y + item.height / 2 - imageSize.height / 2 } } : {}) } : {}),
                            metadata: {
                                ...item.metadata,
                                ...(makePrimary ? imageMetadata(uploadedImage) : { status: NODE_STATUS_SUCCESS }),
                                imageJobRecoverable: usedServerJob,
                                images: item.metadata?.images?.map((current) => (current.id === retryImage.id ? retryImage : current)),
                                primaryImageId: makePrimary ? retryImage.id : item.metadata?.primaryImageId,
                                prompt,
                                ...generationMetadata,
                            },
                        };
                    }),
                );
            } catch (error) {
                if (isGenerationCanceled(error)) return;
                const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                message.error(errorDetails);
                if (node.type === CanvasNodeType.Video && node.metadata?.videoTaskId) {
                    void syncCanvasVideoGenerationAsset({
                        clientId: node.id,
                        prompt: node.metadata?.prompt || prompt,
                        model: generationConfig.model,
                        taskId: node.metadata.videoTaskId,
                        status: "failed",
                        error: errorDetails,
                    });
                }
                setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, status: item.metadata?.content ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR, errorDetails: item.metadata?.content ? undefined : errorDetails, images: item.metadata?.images?.map((image) => (image.id === imageId ? { ...image, status: NODE_STATUS_ERROR, errorDetails } : image)) } } : item)));
            } finally {
                finishGenerationRequest(node.id, controller);
            }
            } finally {
                markNodeIdle(node.id);
            }
        },
        [confirmGenerationQuota, effectiveConfig, finishGenerationRequest, isAiConfigReady, markNodeIdle, message, openConfigDialog, startGenerationRequest, t, tryBeginNodeGeneration],
    );

    const deleteBatchImage = useCallback((nodeId: string, imageId: string) => {
        const node = nodesRef.current.find((item) => item.id === nodeId);
        if ((node?.metadata?.images?.length || 0) <= 2) setExpandedImageNodeIds((current) => new Set([...current].filter((id) => id !== nodeId)));
        setNodes((prev) =>
            prev.map((item) => {
                if (item.id !== nodeId) return item;
                const images = item.metadata?.images?.filter((image) => image.id !== imageId) || [];
                return { ...item, metadata: { ...item.metadata, images, count: images.length, primaryImageId: item.metadata?.primaryImageId === imageId ? images[0]?.id : item.metadata?.primaryImageId } };
            }),
        );
    }, []);

    const retryBatchImage = useCallback((node: CanvasNodeData, imageId: string) => void handleRetryNode(node, imageId), [handleRetryNode]);

    const generateImageFromTextNode = useCallback(
        (node: CanvasNodeData) => {
            const prompt = (node.metadata?.content || node.metadata?.prompt || "").trim();
            if (!prompt) {
                message.warning(t("canvas.projectPage.emptyTextImage"));
                return;
            }
            const sourceNode = nodesRef.current.find((item) => item.id === node.id);
            if (!sourceNode) return;
            const nodeSize = getNodeSpec(CanvasNodeType.Config);
            const configNode = createCanvasNode(
                CanvasNodeType.Config,
                {
                    x: sourceNode.position.x + sourceNode.width + 96 + nodeSize.width / 2,
                    y: sourceNode.position.y + sourceNode.height / 2,
                },
                {
                    prompt: "",
                    model: effectiveConfig.imageModel || effectiveConfig.model,
                    size: effectiveConfig.size,
                    count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count),
                },
            );
            const connection = { id: nanoid(), fromNodeId: sourceNode.id, toNodeId: configNode.id };
            const nextNodes = nodesRef.current.map((item) => (item.id === sourceNode.id ? { ...item, metadata: { ...item.metadata, content: prompt, prompt, status: NODE_STATUS_SUCCESS } } : item)).concat(configNode);
            const nextConnections = [...connectionsRef.current, connection];
            nodesRef.current = nextNodes;
            connectionsRef.current = nextConnections;
            setNodes(nextNodes);
            setConnections(nextConnections);
            setSelectedNodeIds(new Set([configNode.id]));
            setSelectedConnectionId(null);
            setDialogNodeId(configNode.id);
        },
        [effectiveConfig.canvasImageCount, effectiveConfig.count, effectiveConfig.imageModel, effectiveConfig.model, effectiveConfig.size, message, t],
    );

    const animateImageNode = useCallback(
        (node: CanvasNodeData, fallbackPrompt: string) => {
            void handleGenerateNode(node.id, "video", node.metadata?.prompt || fallbackPrompt);
        },
        [handleGenerateNode],
    );

    const flipUpsideDownImageNode = useCallback(
        async (node: CanvasNodeData) => {
            const hide = message.loading(t("canvas.projectPage.flippingUpsideDown"), 0);
            try {
                const source = await imageToDataUrl({
                    url: node.metadata?.content,
                    dataUrl: node.metadata?.content,
                    storageKey: node.metadata?.storageKey,
                });
                if (!source) {
                    message.warning(t("canvas.projectPage.noImageToFlip"));
                    return;
                }
                const flipped = await rotateFlipDataUrl(source, { rotate: 180 });
                const image = await uploadImage(flipped);
                const size = fitNodeSize(image.width, image.height);
                const childId = nanoid();
                const child: CanvasNodeData = {
                    id: childId,
                    type: CanvasNodeType.Image,
                    title: t("canvas.projectPage.flipUpsideDownResult"),
                    position: { x: node.position.x + node.width + 96, y: node.position.y },
                    width: size.width,
                    height: size.height,
                    metadata: {
                        ...imageMetadata(image),
                        prompt: node.metadata?.prompt,
                    },
                };
                setNodes((prev) => [...prev, child]);
                setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
                setSelectedNodeIds(new Set([childId]));
                setDialogNodeId(childId);
                message.success(t("canvas.projectPage.flipUpsideDownSuccess"));
            } catch (error) {
                message.error(error instanceof Error ? error.message : t("canvas.projectPage.flipUpsideDownFailed"));
            } finally {
                hide();
            }
        },
        [message, t],
    );

    const applyPortraitStyleNode = useCallback(
        async (node: CanvasNodeData, payload: CanvasPortraitStyleConfirm) => {
            if (!node.metadata?.content) return;
            const generationConfig = {
                ...buildGenerationConfig(effectiveConfig, node, "image"),
                model: payload.model,
                imageModel: payload.model,
                count: "1",
            };
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }
            const childId = nanoid();
            const imageConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
            const title = t(`canvas.editors.portraitStyle_${payload.style}`);
            const prompt = payload.prompt;
            const generationMetadata = buildImageGenerationMetadata("edit", generationConfig, 1, [
                { id: node.id, name: `${node.title || node.id}.png`, type: node.metadata.mimeType || "image/png", dataUrl: node.metadata.content, storageKey: node.metadata.storageKey },
            ]);
            setPortraitStyleNodeId(null);
            if (!tryBeginNodeGeneration(childId)) return;
            const loadingSize =
                nodeSizeFromRatio(generationConfig.size, imageConfig.width, imageConfig.height) || imageConfig;
            setNodes((prev) => [
                ...prev,
                {
                    id: childId,
                    type: CanvasNodeType.Image,
                    title,
                    position: { x: node.position.x + node.width + 96, y: node.position.y },
                    width: loadingSize.width,
                    height: loadingSize.height,
                    metadata: { prompt, status: NODE_STATUS_LOADING, ...generationMetadata },
                },
            ]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
            setSelectedNodeIds(new Set([childId]));
            setDialogNodeId(childId);
            const controller = startGenerationRequest(childId, node.id, childId);
            try {
                const image = await requestEdit(
                    generationConfig,
                    prompt,
                    [{ id: node.id, name: `${node.title || node.id}.png`, type: node.metadata.mimeType || "image/png", dataUrl: node.metadata.content, storageKey: node.metadata.storageKey }],
                    undefined,
                    {
                        signal: controller.signal,
                        generationClientId: childId,
                        generationSource: "canvas",
                    },
                ).then((items) => items[0]);
                const uploaded = await uploadImage(image.dataUrl);
                const size = imageNodeSizeFromUpload(
                    uploaded.width,
                    uploaded.height,
                    generationConfig.size,
                    imageConfig.width,
                    imageConfig.height,
                );
                setNodes((prev) =>
                    prev.map((item) =>
                        item.id === childId
                            ? {
                                  ...item,
                                  width: size.width,
                                  height: size.height,
                                  position: {
                                      x: item.position.x + item.width / 2 - size.width / 2,
                                      y: item.position.y + item.height / 2 - size.height / 2,
                                  },
                                  metadata: { ...item.metadata, ...imageMetadata(uploaded), prompt, ...generationMetadata },
                              }
                            : item,
                    ),
                );
                syncCanvasImageGenerationAsset({
                    clientId: childId,
                    prompt,
                    model: generationConfig.imageModel || generationConfig.model,
                    url: uploaded.url,
                    storageKey: uploaded.storageKey,
                    mimeType: uploaded.mimeType,
                    width: uploaded.width,
                    height: uploaded.height,
                    bytes: uploaded.bytes,
                    config: canvasImageAssetConfigFromAi(generationConfig, { mode: "edit", count: 1 }),
                });
            } catch (error) {
                if (isGenerationCanceled(error)) return;
                const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                message.error(errorDetails);
                setNodes((prev) => prev.map((item) => (item.id === childId ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item)));
            } finally {
                finishGenerationRequest(childId, controller);
                markNodeIdle(childId);
            }
        },
        [effectiveConfig, finishGenerationRequest, isAiConfigReady, markNodeIdle, message, openConfigDialog, startGenerationRequest, t, tryBeginNodeGeneration],
    );

    const applyDepthVideoNode = useCallback(
        (node: CanvasNodeData, payload: CanvasDepthVideoConfirm) => {
            if (!node.metadata?.content) return;
            setDepthVideoNodeId(null);
            void handleGenerateNode(node.id, "video", payload.prompt, { model: payload.model });
        },
        [handleGenerateNode],
    );

    const applyPortraitStyleFromUpload = useCallback(
        async (payload: { dataUrl: string; fileName?: string; style: string; model: string; prompt: string }) => {
            const image = await uploadImage(payload.dataUrl);
            const nodeSize = fitNodeSize(image.width, image.height);
            const id = nanoid();
            const vp = viewportRef.current;
            const centerX = (size.width / 2 - vp.x) / vp.k;
            const centerY = (size.height / 2 - vp.y) / vp.k;
            const sourceNode: CanvasNodeData = {
                id,
                type: CanvasNodeType.Image,
                title: (payload.fileName || "portrait").replace(/\.[^.]+$/, "") || "portrait",
                position: { x: centerX - nodeSize.width / 2, y: centerY - nodeSize.height / 2 },
                width: nodeSize.width,
                height: nodeSize.height,
                metadata: imageMetadata(image),
            };
            nodesRef.current = [...nodesRef.current, sourceNode];
            setNodes(nodesRef.current);
            setSelectedNodeIds(new Set([id]));
            setSelectedConnectionId(null);
            await applyPortraitStyleNode(sourceNode, {
                style: payload.style as CanvasPortraitStyleConfirm["style"],
                model: payload.model,
                prompt: payload.prompt,
            });
        },
        [applyPortraitStyleNode, size.height, size.width],
    );

    const applyDepthVideoFromUpload = useCallback(
        async (payload: { dataUrl: string; mediaKind: "image" | "video"; fileName?: string; model: string; prompt: string }) => {
            const vp = viewportRef.current;
            const id = nanoid();
            let sourceNode: CanvasNodeData;
            if (payload.mediaKind === "video") {
                const blob = await fetch(payload.dataUrl).then((response) => response.blob());
                const file = new File([blob], payload.fileName || "video.mp4", { type: blob.type || "video/mp4" });
                const video = await uploadMediaFile(file, "video");
                const nodeSize = fitNodeSize(video.width || 1280, video.height || 720, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                const centerX = (size.width / 2 - vp.x) / vp.k;
                const centerY = (size.height / 2 - vp.y) / vp.k;
                sourceNode = {
                    id,
                    type: CanvasNodeType.Video,
                    title: (payload.fileName || "video").replace(/\.[^.]+$/, "") || "video",
                    position: { x: centerX - nodeSize.width / 2, y: centerY - nodeSize.height / 2 },
                    width: nodeSize.width,
                    height: nodeSize.height,
                    metadata: videoMetadata(video),
                };
            } else {
                const image = await uploadImage(payload.dataUrl);
                const nodeSize = fitNodeSize(image.width, image.height);
                const centerX = (size.width / 2 - vp.x) / vp.k;
                const centerY = (size.height / 2 - vp.y) / vp.k;
                sourceNode = {
                    id,
                    type: CanvasNodeType.Image,
                    title: (payload.fileName || "image").replace(/\.[^.]+$/, "") || "image",
                    position: { x: centerX - nodeSize.width / 2, y: centerY - nodeSize.height / 2 },
                    width: nodeSize.width,
                    height: nodeSize.height,
                    metadata: imageMetadata(image),
                };
            }
            nodesRef.current = [...nodesRef.current, sourceNode];
            setNodes(nodesRef.current);
            setSelectedNodeIds(new Set([id]));
            setSelectedConnectionId(null);
            applyDepthVideoNode(sourceNode, { model: payload.model, prompt: payload.prompt });
        },
        [applyDepthVideoNode, size.height, size.width],
    );

    const updateScriptStoryboard = useCallback((scriptId: string, rows: StoryboardRow[]) => {
        setNodes((prev) => prev.map((node) => (node.id === scriptId ? { ...node, metadata: { ...node.metadata, storyboard: { rows } } } : node)));
    }, []);

    const generateStoryboardImages = useCallback(
        async (scriptNode: CanvasNodeData) => {
            if (storyboardBusyRef.current) {
                message.warning(t("canvas.storyboard.busy"));
                return;
            }
            const storyboard = normalizeStoryboard(scriptNode.metadata?.storyboard);
            const plots = storyboard.rows.filter((row) => row.plotDescription.trim());
            if (!plots.length) {
                message.warning(t("canvas.storyboard.needPlot"));
                return;
            }
            const imageConfig = buildGenerationConfig(effectiveConfig, undefined, "image");
            if (!isAiConfigReady(imageConfig, imageConfig.model)) {
                openConfigDialog(true);
                return;
            }
            const approved = await confirmGenerationQuota({
                modelValue: imageConfig.model,
                mode: "image",
                count: plots.length,
            });
            if (!approved) return;

            const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
            let nextNodes = [...nodesRef.current];
            let nextConnections = [...connectionsRef.current];
            const nextRows = storyboard.rows.map((row) => ({ ...row }));
            const generateIds: string[] = [];
            nextRows.forEach((row, index) => {
                const plot = row.plotDescription.trim();
                if (!plot) return;
                const existing = row.imageNodeId ? nextNodes.find((item) => item.id === row.imageNodeId) : undefined;
                if (existing) {
                    nextNodes = nextNodes.map((item) => (item.id === existing.id ? { ...item, metadata: { ...item.metadata, prompt: plot } } : item));
                    generateIds.push(existing.id);
                    return;
                }
                const imageNode = createCanvasNode(
                    CanvasNodeType.Image,
                    {
                        x: scriptNode.position.x + scriptNode.width + 96 + spec.width / 2,
                        y: scriptNode.position.y + index * (spec.height + 32) + spec.height / 2,
                    },
                    { prompt: plot },
                );
                nextNodes.push(imageNode);
                nextConnections.push({ id: nanoid(), fromNodeId: scriptNode.id, toNodeId: imageNode.id });
                nextRows[index] = { ...row, imageNodeId: imageNode.id };
                generateIds.push(imageNode.id);
            });
            nextNodes = nextNodes.map((node) => (node.id === scriptNode.id ? { ...node, metadata: { ...node.metadata, storyboard: { rows: nextRows } } } : node));
            nodesRef.current = nextNodes;
            connectionsRef.current = nextConnections;
            setNodes(nextNodes);
            setConnections(nextConnections);

            storyboardBusyRef.current = true;
            setStoryboardBusy(true);
            try {
                for (const id of generateIds) {
                    const target = nodesRef.current.find((item) => item.id === id);
                    await handleGenerateNode(id, "image", target?.metadata?.prompt || "", { skipQuotaConfirm: true });
                }
            } finally {
                storyboardBusyRef.current = false;
                setStoryboardBusy(false);
            }
        },
        [confirmGenerationQuota, effectiveConfig, handleGenerateNode, isAiConfigReady, message, openConfigDialog, t],
    );

    const generateStoryboardVideos = useCallback(
        async (scriptNode: CanvasNodeData, mode: "keyframe" | "direct") => {
            if (storyboardBusyRef.current) {
                message.warning(t("canvas.storyboard.busy"));
                return;
            }
            const storyboard = normalizeStoryboard(scriptNode.metadata?.storyboard);
            const plots = storyboard.rows.filter((row) => row.plotDescription.trim());
            if (!plots.length) {
                message.warning(t("canvas.storyboard.needPlot"));
                return;
            }
            if (mode === "keyframe") {
                const missingStill = plots.some((row) => {
                    const image = row.imageNodeId ? nodesRef.current.find((item) => item.id === row.imageNodeId) : undefined;
                    return !image?.metadata?.content;
                });
                if (missingStill) {
                    message.warning(t("canvas.storyboard.needKeyframeImage"));
                    return;
                }
            }
            const videoConfig = buildGenerationConfig(effectiveConfig, undefined, "video");
            if (!isAiConfigReady(videoConfig, videoConfig.model)) {
                openConfigDialog(true);
                return;
            }
            // Quota dialog shows "N videos × each S seconds"; use average shot length.
            const avgSeconds = Math.max(
                1,
                Math.round(plots.reduce((sum, row) => sum + (row.durationSeconds || 5), 0) / plots.length),
            );
            const approved = await confirmGenerationQuota({
                modelValue: videoConfig.model,
                mode: "video",
                count: plots.length,
                seconds: avgSeconds,
                resolution: videoConfig.vquality,
            });
            if (!approved) return;

            const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Video];
            let nextNodes = [...nodesRef.current];
            let nextConnections = [...connectionsRef.current];
            const nextRows = storyboard.rows.map((row) => ({ ...row }));
            const generateIds: string[] = [];
            nextRows.forEach((row, index) => {
                const plot = row.plotDescription.trim();
                if (!plot) return;
                const existing = row.videoNodeId ? nextNodes.find((item) => item.id === row.videoNodeId && !item.metadata?.content) : undefined;
                const videoNode =
                    existing ||
                    createCanvasNode(
                        CanvasNodeType.Video,
                        {
                            x: scriptNode.position.x + scriptNode.width + NODE_DEFAULT_SIZE[CanvasNodeType.Image].width + spec.width / 2 + 192,
                            y: scriptNode.position.y + index * (spec.height + 32) + spec.height / 2,
                        },
                        {
                            prompt: plot,
                            seconds: String(row.durationSeconds || 5),
                        },
                    );
                if (!existing) {
                    nextNodes.push(videoNode);
                    const fromId = mode === "keyframe" && row.imageNodeId ? row.imageNodeId : scriptNode.id;
                    nextConnections.push({ id: nanoid(), fromNodeId: fromId, toNodeId: videoNode.id });
                    nextRows[index] = { ...row, videoNodeId: videoNode.id };
                } else {
                    nextNodes = nextNodes.map((item) =>
                        item.id === existing.id
                            ? {
                                  ...item,
                                  metadata: {
                                      ...item.metadata,
                                      prompt: plot,
                                      seconds: String(row.durationSeconds || 5),
                                  },
                              }
                            : item,
                    );
                    generateIds.push(existing.id);
                    return;
                }
                generateIds.push(videoNode.id);
            });
            nextNodes = nextNodes.map((node) => (node.id === scriptNode.id ? { ...node, metadata: { ...node.metadata, storyboard: { rows: nextRows } } } : node));
            nodesRef.current = nextNodes;
            connectionsRef.current = nextConnections;
            setNodes(nextNodes);
            setConnections(nextConnections);

            storyboardBusyRef.current = true;
            setStoryboardBusy(true);
            try {
                for (const id of generateIds) {
                    const target = nodesRef.current.find((item) => item.id === id);
                    await handleGenerateNode(id, "video", target?.metadata?.prompt || "", { skipQuotaConfirm: true });
                }
            } finally {
                storyboardBusyRef.current = false;
                setStoryboardBusy(false);
            }
        },
        [confirmGenerationQuota, effectiveConfig, handleGenerateNode, isAiConfigReady, message, openConfigDialog, t],
    );

    const insertAssistantImage = useCallback(
        async (image: CanvasAssistantImage) => {
            const storedImage = image.storageKey ? { url: image.dataUrl, storageKey: image.storageKey, width: 1, height: 1, bytes: 0, mimeType: "image/png" } : await uploadImage(image.dataUrl);
            const meta = storedImage.width === 1 && storedImage.height === 1 ? await readImageMeta(storedImage.url) : storedImage;
            const imageSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
            const config =
                meta.width > 0 && meta.height > 0 ? fitNodeSize(meta.width, meta.height) : { width: imageSpec.width, height: imageSpec.height };
            const center = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
            const id = `image-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            const node: CanvasNodeData = {
                id,
                type: CanvasNodeType.Image,
                title: image.prompt.slice(0, 32) || "Generated Image",
                position: { x: center.x - config.width / 2, y: center.y - config.height / 2 },
                width: config.width,
                height: config.height,
                metadata: { ...imageMetadata({ ...storedImage, width: meta.width, height: meta.height }), prompt: image.prompt },
            };

            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([id]));
            setSelectedConnectionId(null);
            setDialogNodeId(id);
        },
        [screenToCanvas, size.height, size.width],
    );

    const insertAssistantText = useCallback(
        (text: string, title?: string) => {
            const center = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
            const node = {
                ...createCanvasNode(CanvasNodeType.Text, center, { content: text, status: NODE_STATUS_SUCCESS }),
                title: title || text.slice(0, 32) || "Assistant Text",
            };

            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([node.id]));
            setSelectedConnectionId(null);
        },
        [screenToCanvas, size.height, size.width],
    );

    const importScriptNodes = useCallback(
        (items: ScriptNodeInput[]) => {
            const created = buildScriptNodes(items, nodesRef.current, getCanvasCenter());
            if (!created.length) return;
            setNodes((prev) => [...prev, ...created]);
            setSelectedNodeIds(new Set(created.map((node) => node.id)));
            setSelectedConnectionId(null);
            setContextMenu(null);
            setViewport(viewportToFitNodes(created, size));
        },
        [getCanvasCenter, size],
    );

    const handleAssetInsert = useCallback(
        (payload: InsertAssetPayload) => {
            if (payload.kind === "text") {
                insertAssistantText(payload.content, payload.title);
            } else if (payload.kind === "video") {
                const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Video];
                const center = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
                const id = `video-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                const nextSize = fitNodeSize(payload.width || spec.width, payload.height || spec.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                setNodes((prev) => [
                    ...prev,
                    {
                        id,
                        type: CanvasNodeType.Video,
                        title: payload.title,
                        position: { x: center.x - nextSize.width / 2, y: center.y - nextSize.height / 2 },
                        width: nextSize.width,
                        height: nextSize.height,
                        metadata: { content: payload.url, storageKey: payload.storageKey, status: NODE_STATUS_SUCCESS, naturalWidth: payload.width, naturalHeight: payload.height },
                    },
                ]);
                setSelectedNodeIds(new Set([id]));
            } else {
                insertAssistantImage({ id: `asset-${Date.now()}`, prompt: payload.title, dataUrl: payload.dataUrl, storageKey: payload.storageKey });
            }
            setAssetManagerOpen(false);
        },
        [insertAssistantImage, insertAssistantText, screenToCanvas, size.height, size.width],
    );

    // Memoize every callback and render function passed to CanvasNode.
    // CanvasNode uses React.memo, but new prop references would invalidate it on every render and rerender every node
    // during click, hover, or viewport changes, which is especially expensive for Markdown. These useCallback values
    // and their memoized map/handler dependencies remain stable during interaction, so unchanged nodes do not rerender.
    const handleNodeHoverStart = useCallback((nodeId: string) => {
        if (nodeDraggingRef.current) return;
        setHoveredNodeId(nodeId);
    }, []);
    const handleNodeHoverEnd = useCallback((nodeId: string) => {
        setHoveredNodeId((current) => (current === nodeId ? null : current));
    }, []);
    const handleNodeViewImage = useCallback((node: CanvasNodeData, imageId?: string) => {
        setPreviewNodeId(node.id);
        setPreviewImageId(imageId || null);
    }, []);
    const handleNodeRetry = useCallback((node: CanvasNodeData) => void handleRetryNode(node), [handleRetryNode]);
    const handleCheckVideoStatus = useCallback(
        async (node: CanvasNodeData, options?: { silent?: boolean }): Promise<boolean> => {
            if (node.type !== CanvasNodeType.Video) return false;
            const taskId = node.metadata?.videoTaskId?.trim();
            if (!taskId) {
                if (!options?.silent) message.warning(t("canvas.projectPage.videoTaskMissing"));
                return false;
            }
            if (generationRequestsRef.current.has(node.id)) {
                if (options?.silent) return true;
                // Manual click: abort the in-flight poll and start a fresh status check so Network shows a new request.
                const existing = generationRequestsRef.current.get(node.id);
                existing?.controller.abort();
                generationRequestsRef.current.delete(node.id);
                message.info(t("canvas.projectPage.videoStatusRechecking"));
            }
            const generationConfig = {
                ...buildGenerationConfig(effectiveConfig, node, "video"),
                model: node.metadata?.videoTaskModel || node.metadata?.model || effectiveConfig.videoModel || effectiveConfig.model,
            };
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                // Keep loading on silent resume so we can retry once AI config is ready.
                if (!options?.silent) {
                    message.warning(t("canvas.projectPage.videoStatusConfigRequired"));
                    openConfigDialog(true);
                }
                return false;
            }
            const ignoreResultUrls = (node.metadata?.references || []).filter((url): url is string => Boolean(url));
            // metadata.references is a flat ignore list (images+videos+audios). Split by URL
            // kind so resume sync does not dump .mp4 into config.images.
            const splitRefs = splitGenerationReferenceUrls(ignoreResultUrls);
            const videoAssetConfig = canvasVideoAssetConfigFromAi(generationConfig, {
                images: splitRefs.images,
                videos: splitRefs.videos,
                audios: splitRefs.audios,
                taskProvider: node.metadata?.videoTaskProvider,
            });
            const task: VideoGenerationTask = {
                id: taskId,
                provider: node.metadata?.videoTaskProvider || "openai",
                model: node.metadata?.videoTaskModel || generationConfig.model,
                submittedReferenceUrls: ignoreResultUrls,
            };
            markNodeRunning(node.id);
            setNodes((prev) =>
                prev.map((item) =>
                    item.id === node.id
                        ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_LOADING, errorDetails: undefined } }
                        : item,
                ),
            );
            const controller = startGenerationRequest(node.id, node.id, node.id);
            try {
                // Do not upsert pending before the poll: a missing task (task_not_exist)
                // must not invent a generation_assets row for this status check.
                const state = await pollVideoGenerationTask(generationConfig, task, {
                    signal: controller.signal,
                    ...(ignoreResultUrls.length ? { ignoreResultUrls } : {}),
                });
                if (state.status === "pending") {
                    void syncCanvasVideoGenerationAsset({
                        clientId: node.id,
                        prompt: node.metadata?.prompt,
                        model: task.model || generationConfig.model,
                        taskId: task.id, attemptId: task.attemptId,
                        status: "pending",
                        excludeUrls: mergeReferenceUrlLists(ignoreResultUrls, task.submittedReferenceUrls),
                        config: videoAssetConfig,
                    });
                    if (typeof state.progress === "number") {
                        setNodes((prev) =>
                            prev.map((item) =>
                                item.id === node.id
                                    ? { ...item, metadata: { ...item.metadata, generationProgress: state.progress } }
                                    : item,
                            ),
                        );
                    }
                    if (!options?.silent) message.info(t("canvas.projectPage.videoStillPending", { id: taskId }));
                    const video = await storeGeneratedVideo(
                        await waitForVideoGenerationTask(
                            generationConfig,
                            task,
                            videoWaitOptions(controller.signal, (progress) => {
                                setNodes((prev) =>
                                    prev.map((item) =>
                                        item.id === node.id
                                            ? { ...item, metadata: { ...item.metadata, generationProgress: progress } }
                                            : item,
                                    ),
                                );
                            }, ignoreResultUrls),
                        ),
                        {
                            onRemirrored: applyRemirroredCanvasVideo(node.id, {
                                prompt: node.metadata?.prompt,
                                model: task.model || generationConfig.model,
                                taskId: task.id,
                                attemptId: task.attemptId,
                                excludeUrls: mergeReferenceUrlLists(ignoreResultUrls, task.submittedReferenceUrls),
                                config: videoAssetConfig,
                            }),
                        },
                    );
                    const videoSize = fitNodeSize(video.width || node.width, video.height || node.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                    await syncCanvasVideoGenerationAsset({
                        clientId: node.id,
                        prompt: node.metadata?.prompt,
                        model: task.model || generationConfig.model,
                        taskId: task.id, attemptId: task.attemptId,
                        url: video.url,
                        storageKey: video.storageKey,
                        mimeType: video.mimeType,
                        width: video.width,
                        height: video.height,
                        bytes: video.bytes,
                        excludeUrls: mergeReferenceUrlLists(ignoreResultUrls, task.submittedReferenceUrls),
                        config: videoAssetConfig,
                    });
                    setNodes((prev) =>
                        prev.map((item) =>
                            item.id === node.id
                                ? {
                                      ...item,
                                      width: videoSize.width,
                                      height: videoSize.height,
                                      position: {
                                          x: item.position.x + item.width / 2 - videoSize.width / 2,
                                          y: item.position.y + item.height / 2 - videoSize.height / 2,
                                      },
                                      metadata: {
                                          ...item.metadata,
                                          ...videoMetadata(video),
                                          generationProgress: undefined,
                                          status: NODE_STATUS_SUCCESS,
                                          errorDetails: undefined,
                                          videoTaskId: task.id,
                                          videoTaskProvider: task.provider,
                                          videoTaskModel: task.model,
                                      },
                                  }
                                : item,
                        ),
                    );
                    if (!options?.silent) message.success(t("canvas.projectPage.videoStatusRecovered"));
                    return true;
                }
                if (state.status === "failed") {
                    setNodes((prev) =>
                        prev.map((item) =>
                            item.id === node.id
                                ? {
                                      ...item,
                                      metadata: {
                                          ...item.metadata,
                                          status: NODE_STATUS_ERROR,
                                          errorDetails: `${state.error}\n${t("canvas.projectPage.videoTaskId", { id: taskId })}`,
                                      },
                                  }
                                : item,
                        ),
                    );
                    if (!options?.silent) message.error(state.error);
                    return true;
                }
                const video = await storeGeneratedVideo(state.result, {
                    onRemirrored: applyRemirroredCanvasVideo(node.id, {
                        prompt: node.metadata?.prompt,
                        model: task.model || generationConfig.model,
                        taskId: task.id,
                        attemptId: task.attemptId,
                        excludeUrls: mergeReferenceUrlLists(ignoreResultUrls, task.submittedReferenceUrls),
                        config: videoAssetConfig,
                    }),
                });
                const videoSize = fitNodeSize(video.width || node.width, video.height || node.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                await syncCanvasVideoGenerationAsset({
                    clientId: node.id,
                    prompt: node.metadata?.prompt,
                    model: task.model || generationConfig.model,
                    taskId: task.id, attemptId: task.attemptId,
                    url: video.url,
                    storageKey: video.storageKey,
                    mimeType: video.mimeType,
                    width: video.width,
                    height: video.height,
                    bytes: video.bytes,
                    excludeUrls: mergeReferenceUrlLists(ignoreResultUrls, task.submittedReferenceUrls),
                    config: videoAssetConfig,
                });
                setNodes((prev) =>
                    prev.map((item) =>
                        item.id === node.id
                            ? {
                                  ...item,
                                  width: videoSize.width,
                                  height: videoSize.height,
                                  position: {
                                      x: item.position.x + item.width / 2 - videoSize.width / 2,
                                      y: item.position.y + item.height / 2 - videoSize.height / 2,
                                  },
                                  metadata: {
                                      ...item.metadata,
                                      ...videoMetadata(video),
                                      generationProgress: undefined,
                                      status: NODE_STATUS_SUCCESS,
                                      errorDetails: undefined,
                                      videoTaskId: task.id,
                                      videoTaskProvider: task.provider,
                                      videoTaskModel: task.model,
                                  },
                              }
                            : item,
                    ),
                );
                if (!options?.silent) message.success(t("canvas.projectPage.videoStatusRecovered"));
                return true;
            } catch (error) {
                if (!isGenerationCanceled(error)) {
                    const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                    if (!options?.silent) message.error(errorDetails);
                    // Missing/expired task ids must not create or flip a generation record.
                    if (!isTaskNotExistError(errorDetails)) {
                        void syncCanvasVideoGenerationAsset({
                            clientId: node.id,
                            prompt: node.metadata?.prompt,
                            model: node.metadata?.videoTaskModel || node.metadata?.model || generationConfig.model,
                            taskId,
                            status: "failed",
                            error: errorDetails,
                            config: videoAssetConfig,
                        });
                    }
                    setNodes((prev) =>
                        prev.map((item) =>
                            item.id === node.id
                                ? {
                                      ...item,
                                      metadata: {
                                          ...item.metadata,
                                          status: item.metadata?.content ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR,
                                          errorDetails: item.metadata?.content
                                              ? undefined
                                              : `${errorDetails}\n${t("canvas.projectPage.videoTaskId", { id: taskId })}`,
                                      },
                                  }
                                : item,
                        ),
                    );
                }
                return true;
            } finally {
                finishGenerationRequest(node.id, controller);
                releaseNodeRunningUi(node.id);
            }
        },
        [effectiveConfig, finishGenerationRequest, isAiConfigReady, markNodeRunning, message, openConfigDialog, releaseNodeRunningUi, startGenerationRequest, t],
    );

    useEffect(() => {
        if (!projectLoaded) return;
        for (const node of nodes) {
            if (!isRecoverableVideoGeneration(node)) continue;
            const taskId = node.metadata?.videoTaskId?.trim();
            if (!taskId) continue;
            const resumeKey = `${node.id}:${taskId}`;
            if (resumedVideoTasksRef.current.has(resumeKey)) continue;
            if (generationRequestsRef.current.has(node.id)) continue;
            resumedVideoTasksRef.current.add(resumeKey);
            void handleCheckVideoStatus(node, { silent: true }).then((started) => {
                if (!started) resumedVideoTasksRef.current.delete(resumeKey);
            });
        }
    }, [handleCheckVideoStatus, nodes, projectLoaded]);

    const handleResumeImageJobs = useCallback(
        async (node: CanvasNodeData) => {
            if (!isRecoverableImageGeneration(node)) return false;
            if (generationRequestsRef.current.has(node.id)) return false;
            const loadingSlots =
                node.metadata?.images?.filter((image) => image.status === NODE_STATUS_LOADING).map((image) => image.id) || [];
            if (!loadingSlots.length) {
                setNodes((prev) =>
                    prev.map((item) =>
                        item.id === node.id
                            ? {
                                  ...item,
                                  metadata: {
                                      ...item.metadata,
                                      status: NODE_STATUS_ERROR,
                                      imageJobRecoverable: false,
                                      errorDetails: t("canvas.generation.interrupted"),
                                  },
                              }
                            : item,
                    ),
                );
                return false;
            }

            const controller = startGenerationRequest(node.id, node.id, node.id);
            const imageConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
            let hasSuccess = Boolean(node.metadata?.content);
            let hasFailure = false;
            try {
                await Promise.all(
                    loadingSlots.map(async (imageId) => {
                        try {
                            const existing = await getGenerationAssetByClientId(imageId);
                            if (!existing) {
                                hasFailure = true;
                                setNodes((prev) =>
                                    prev.map((item) =>
                                        item.id === node.id
                                            ? {
                                                  ...item,
                                                  metadata: {
                                                      ...item.metadata,
                                                      images: item.metadata?.images?.map((image) =>
                                                          image.id === imageId
                                                              ? {
                                                                    ...image,
                                                                    status: NODE_STATUS_ERROR,
                                                                    errorDetails: t("canvas.generation.interrupted"),
                                                                }
                                                              : image,
                                                      ),
                                                  },
                                              }
                                            : item,
                                    ),
                                );
                                return;
                            }
                            const asset =
                                existing.status === "success"
                                    ? existing
                                    : await waitForGenerationAsset(imageId, { signal: controller.signal });
                            const url = asset.assets.find((file) => file.url)?.url;
                            if (!url) throw new Error(t("canvas.projectPage.imageJobEmpty"));
                            const uploaded = await uploadImage(url);
                            const item: CanvasNodeImage = {
                                id: imageId,
                                status: NODE_STATUS_SUCCESS,
                                content: uploaded.url,
                                storageKey: uploaded.storageKey,
                                naturalWidth: uploaded.width,
                                naturalHeight: uploaded.height,
                                bytes: uploaded.bytes,
                                mimeType: uploaded.mimeType,
                            };
                            const imageSize = imageNodeSizeFromUpload(
                                uploaded.width,
                                uploaded.height,
                                node.metadata?.size,
                                imageConfig.width,
                                imageConfig.height,
                            );
                            setNodes((prev) =>
                                prev.map((current) => {
                                    if (current.id !== node.id) return current;
                                    const images = current.metadata?.images?.map((image) => (image.id === imageId ? item : image)) || [];
                                    if (current.metadata?.primaryImageId && current.metadata.primaryImageId !== imageId) {
                                        return { ...current, metadata: { ...current.metadata, images } };
                                    }
                                    const center = {
                                        x: current.position.x + current.width / 2,
                                        y: current.position.y + current.height / 2,
                                    };
                                    return {
                                        ...current,
                                        position: { x: center.x - imageSize.width / 2, y: center.y - imageSize.height / 2 },
                                        ...imageSize,
                                        metadata: {
                                            ...current.metadata,
                                            ...imageMetadata(uploaded),
                                            images,
                                            primaryImageId: imageId,
                                            errorDetails: undefined,
                                        },
                                    };
                                }),
                            );
                            hasSuccess = true;
                        } catch (error) {
                            if (isGenerationCanceled(error)) return;
                            hasFailure = true;
                            const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                            setNodes((prev) =>
                                prev.map((item) =>
                                    item.id === node.id
                                        ? {
                                              ...item,
                                              metadata: {
                                                  ...item.metadata,
                                                  images: item.metadata?.images?.map((image) =>
                                                      image.id === imageId ? { ...image, status: NODE_STATUS_ERROR, errorDetails } : image,
                                                  ),
                                              },
                                          }
                                        : item,
                                ),
                            );
                        }
                    }),
                );
                setNodes((prev) =>
                    prev.map((item) =>
                        item.id === node.id
                            ? {
                                  ...item,
                                  metadata: {
                                      ...item.metadata,
                                      status: hasSuccess ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR,
                                      imageJobRecoverable: false,
                                      errorDetails: hasSuccess ? undefined : t("canvas.projectPage.allFailed"),
                                  },
                              }
                            : item,
                    ),
                );
                if (hasSuccess && !hasFailure) {
                    // silent recovery
                } else if (hasFailure && !hasSuccess) {
                    // already marked error
                }
                return hasSuccess || hasFailure;
            } finally {
                finishGenerationRequest(node.id, controller);
            }
        },
        [finishGenerationRequest, startGenerationRequest, t],
    );

    useEffect(() => {
        if (!projectLoaded) return;
        for (const node of nodesRef.current) {
            if (!isRecoverableImageGeneration(node)) continue;
            const resumeKey = node.id;
            if (resumedImageJobsRef.current.has(resumeKey)) continue;
            if (generationRequestsRef.current.has(node.id)) continue;
            resumedImageJobsRef.current.add(resumeKey);
            void handleResumeImageJobs(node).then((started) => {
                if (!started) resumedImageJobsRef.current.delete(resumeKey);
            });
        }
    }, [handleResumeImageJobs, projectLoaded]);

    const handleNodeCheckVideoStatus = useCallback((node: CanvasNodeData) => void handleCheckVideoStatus(node), [handleCheckVideoStatus]);
    const handleNodeContextMenu = useCallback((event: ReactMouseEvent, nodeId: string) => {
        event.preventDefault();
        event.stopPropagation();
        setContextMenu({ type: "node", x: event.clientX, y: event.clientY, nodeId });
    }, []);

    const renderNodePanelImpl = useCallback(
        (panelNode: CanvasNodeData) =>
            getNodeDefinition(panelNode.type)?.Panel ? (
                renderPluginPanel(panelNode)
            ) : panelNode.type === CanvasNodeType.Config ? (
                <CanvasConfigComposer
                    value={panelNode.metadata?.composerContent ?? panelNode.metadata?.prompt ?? ""}
                    inputs={configInputsById.get(panelNode.id) || []}
                    onChange={(composerContent) => handleConfigNodeChange(panelNode.id, { composerContent })}
                    onClose={() => setDialogNodeId(null)}
                />
            ) : (
                <CanvasNodePromptPanel
                    node={panelNode}
                    isRunning={runningNodeIds.has(panelNode.id)}
                    mentionReferences={mentionReferencesByNodeId.get(panelNode.id) || EMPTY_REFERENCES}
                    onPromptChange={handleNodePromptChange}
                    onConfigChange={handleConfigNodeChange}
                    onGenerate={handleGenerateNode}
                    onConnectResource={(reference) => connectMentionReference(panelNode.id, reference.nodeId)}
                    modeOverride={getNodeDefinition(panelNode.type)?.useBuiltinPanel?.mode}
                    onImageSettingsOpenChange={(open) => {
                        setNodeImageSettingsOpen(open);
                        if (open) setToolbarNodeId(null);
                    }}
                />
            ),
        [configInputsById, connectMentionReference, handleConfigNodeChange, handleGenerateNode, handleNodePromptChange, mentionReferencesByNodeId, renderPluginPanel, runningNodeIds],
    );

    const renderNodeContentPanelImpl = useCallback(
        (contentNode: CanvasNodeData) => {
            if (contentNode.type === CanvasNodeType.Director) {
                const scene = (currentProject?.directorScenes || []).find((item) => item.id === contentNode.metadata?.directorSceneId) || null;
                return (
                    <CanvasDirectorNodePanel
                        node={contentNode}
                        scene={scene}
                        readNodeContent={(nodeId) => nodesRef.current.find((item) => item.id === nodeId)?.metadata?.content}
                        readNodeStorageKey={(nodeId) => nodesRef.current.find((item) => item.id === nodeId)?.metadata?.storageKey}
                        onOpen={() => openDirectorWorkbench(contentNode.id)}
                    />
                );
            }
            if (contentNode.type === CanvasNodeType.Script) {
                return (
                    <CanvasScriptNodeContent
                        node={contentNode}
                        busy={storyboardBusy}
                        onChange={(rows) => updateScriptStoryboard(contentNode.id, rows)}
                        onGenerateImages={() => {
                            void generateStoryboardImages(contentNode);
                        }}
                        onGenerateVideos={(mode) => {
                            void generateStoryboardVideos(contentNode, mode);
                        }}
                    />
                );
            }
            return (
            <CanvasConfigNodePanel
                node={contentNode}
                isRunning={runningNodeIds.has(contentNode.id)}
                inputSummary={getInputSummary(configInputsById.get(contentNode.id) || [])}
                onConfigChange={handleConfigNodeChange}
                onComposerToggle={() => setDialogNodeId((current) => (current === contentNode.id ? null : contentNode.id))}
                onGenerate={(nodeId) => {
                    const target = nodesRef.current.find((item) => item.id === nodeId);
                    void handleGenerateNode(nodeId, target?.metadata?.generationMode || "image", target?.metadata?.composerContent ?? target?.metadata?.prompt ?? "");
                }}
            />
            );
        },
        [configInputsById, currentProject?.directorScenes, generateStoryboardImages, generateStoryboardVideos, handleConfigNodeChange, handleGenerateNode, openDirectorWorkbench, runningNodeIds, storyboardBusy, updateScriptStoryboard],
    );

    // Keep CanvasNode memo stable: panel renderers change often (running set, mentions),
    // but most nodes only need the latest impl when their own panel is open.
    const renderNodePanelRef = useRef(renderNodePanelImpl);
    const renderNodeContentPanelRef = useRef(renderNodeContentPanelImpl);
    renderNodePanelRef.current = renderNodePanelImpl;
    renderNodeContentPanelRef.current = renderNodeContentPanelImpl;
    const renderNodePanel = useCallback((panelNode: CanvasNodeData) => renderNodePanelRef.current(panelNode), []);
    const renderNodeContentPanel = useCallback((contentNode: CanvasNodeData) => renderNodeContentPanelRef.current(contentNode), []);

    if (!canvasReady) return <CanvasRefreshShell />;

    return (
        <main className="flex h-full min-h-0 overflow-hidden" style={{ background: theme.canvas.background, color: theme.node.text }}>
            {workspaceMode === "canvas" ? (
                <CanvasSidePanel nodes={nodes} selectedNodeIds={selectedNodeIds} onFocusNode={focusNode} onPreviewNode={setPreviewNodeId} />
            ) : null}
            <section className="relative min-w-0 flex-1 overflow-hidden">
                <CanvasTopBar
                    projectId={projectId}
                    title={currentProject?.title || t("canvas.projectPage.untitledCanvas")}
                    titleDraft={titleDraft}
                    isTitleEditing={titleEditing}
                    onTitleDraftChange={setTitleDraft}
                    onStartTitleEditing={startTitleEditing}
                    onFinishTitleEditing={finishTitleEditing}
                    onCancelTitleEditing={() => setTitleEditing(false)}
                    canUndo={historyState.canUndo}
                    canRedo={historyState.canRedo}
                    saveDirty={cloudDirty || manualSaving}
                    saveSaving={manualSaving}
                    onSaveProject={() => void saveCurrentProject()}
                    onProjects={() => {
                        if (embedded) {
                            window.location.assign(homeHref.includes("/canvas") ? homeHref : `${homeHref.replace(/\/$/, "")}/canvas`);
                            return;
                        }
                        navigate("/canvas");
                    }}
                    onCreateProject={createAndOpenProject}
                    onDeleteProject={deleteCurrentProject}
                    onExportProject={exportCurrentProject}
                    onOpenFolder={isTauri() ? openCanvasFolder : undefined}
                    onImportImage={() => handleUploadRequest()}
                    onUndo={undoCanvas}
                    onRedo={redoCanvas}
                    onVersionRestored={(project) => void handleVersionRestored(project)}
                    agentOpen={agentPanelOpen}
                    onToggleAgent={toggleAgentPanel}
                    workspaceMode={workspaceMode}
                    onWorkspaceModeChange={setWorkspaceMode}
                />

                {workspaceMode === "editor" ? (
                    <ProjectEditorShell
                        projectId={projectId}
                        title={currentProject?.title || t("canvas.projectPage.untitledCanvas")}
                        onOpenFolder={isTauri() ? openCanvasFolder : undefined}
                    />
                ) : null}

                {workspaceMode === "canvas" ? (
                <>
                <InfiniteCanvas
                    containerRef={containerRef}
                    viewport={viewport}
                    tool={canvasTool}
                    backgroundMode={backgroundMode}
                    onViewportChange={(next) => {
                        setViewport(next);
                        setContextMenu(null);
                    }}
                    onCanvasMouseDown={handleCanvasMouseDown}
                    onCanvasDeselect={deselectCanvas}
                    onCanvasDoubleClick={(event) => {
                        setContextMenu(null);
                        setNodeCreatePosition(screenToCanvas(event.clientX, event.clientY));
                    }}
                    onContextMenu={preventCanvasContextMenu}
                    onDrop={handleDrop}
                >
                    <svg className="absolute left-0 top-0 h-[10000px] w-[10000px] overflow-visible" style={{ pointerEvents: "none", transform: "translateZ(0)", zIndex: 0 }}>
                        {connections
                            .map((connection) => {
                                const from = nodeById.get(connection.fromNodeId);
                                const to = nodeById.get(connection.toNodeId);
                                if (!from || !to) return null;

                                return (
                                    <ConnectionPath
                                        key={connection.id}
                                        connection={connection}
                                        from={from}
                                        to={to}
                                        active={selectedConnectionId === connection.id || relatedHighlight.connectionIds.has(connection.id)}
                                        onSelect={() => {
                                            setSelectedConnectionId(connection.id);
                                            setSelectedNodeIds(new Set());
                                            setContextMenu(null);
                                        }}
                                        onContextMenu={(event) => {
                                            setSelectedConnectionId(connection.id);
                                            setSelectedNodeIds(new Set());
                                            setContextMenu({ type: "connection", x: event.clientX, y: event.clientY, connectionId: connection.id });
                                        }}
                                    />
                                );
                            })}
                        {connectingParams ? <ActiveConnectionPath node={nodeById.get(connectingParams.nodeId)} handle={connectingParams} mouseWorld={mouseWorld} target={connectionTargetNodeId ? nodeById.get(connectionTargetNodeId) : undefined} /> : null}
                    </svg>

                    {visibleNodes.map((node) => (
                        <CanvasNode
                            key={node.id}
                            data={node}
                            scale={viewport.k}
                            isSelected={selectedNodeIds.has(node.id)}
                            isRelated={relatedHighlight.nodeIds.has(node.id)}
                            isFocusRelated={activeNodeId === node.id}
                            isConnectionTarget={connectionTargetNodeId === node.id}
                            isConnecting={Boolean(connectingParams)}
                            showPanel={!isNodeResizing && dialogNodeId === node.id && !selectionBox && !getNodeDefinition(node.type)?.hidePanel}
                            groupChildCount={groupChildCountById.get(node.id) || 0}
                            isGroupDropTarget={dropTargetGroupId === node.id}
                            batchExpanded={expandedImageNodeIds.has(node.id)}
                            showImageInfo={showImageInfo}
                            mentionReferences={mentionReferencesByNodeId.get(node.id) || EMPTY_REFERENCES}
                            onConnectResource={(reference) => connectMentionReference(node.id, reference.nodeId)}
                            pluginHost={pluginHost}
                            registryVersion={nodeRegistryVersion}
                            renderPanel={renderNodePanel}
                            renderNodeContent={renderNodeContentPanel}
                            onMouseDown={handleNodeMouseDown}
                            onSelectCapture={handleNodeSelectCapture}
                            onHoverStart={handleNodeHoverStart}
                            onHoverEnd={handleNodeHoverEnd}
                            onConnectStart={handleConnectStart}
                            onResizeStart={handleNodeResizeStart}
                            onResize={handleNodeResize}
                            onResizeEnd={handleNodeResizeEnd}
                            onContentChange={handleNodeContentChange}
                            onTitleChange={handleNodeTitleChange}
                            onToggleBatch={toggleBatchExpanded}
                            onSetBatchPrimary={setBatchPrimary}
                            onDuplicateBatchImage={duplicateBatchImage}
                            onDownloadBatchImage={downloadBatchImage}
                            onRetryBatchImage={retryBatchImage}
                            onDeleteBatchImage={deleteBatchImage}
                            onRetry={handleNodeRetry}
                            onCheckVideoStatus={handleNodeCheckVideoStatus}
                            onGenerateImage={generateImageFromTextNode}
                            onViewImage={handleNodeViewImage}
                            onImageNaturalSize={handleImageNaturalSize}
                            onContextMenu={handleNodeContextMenu}
                        />
                    ))}

                    {selectionBox ? (
                        <svg
                            className="pointer-events-none absolute z-[100] overflow-visible"
                            style={{
                                left: Math.min(selectionBox.startWorldX, selectionBox.currentWorldX),
                                top: Math.min(selectionBox.startWorldY, selectionBox.currentWorldY),
                                width: Math.abs(selectionBox.currentWorldX - selectionBox.startWorldX),
                                height: Math.abs(selectionBox.currentWorldY - selectionBox.startWorldY),
                            }}
                        >
                            <rect width="100%" height="100%" fill={theme.canvas.selectionFill} stroke={theme.canvas.selectionStroke} strokeOpacity={0.55} strokeWidth={1 / viewport.k} strokeDasharray={`${6 / viewport.k} ${4 / viewport.k}`} />
                        </svg>
                    ) : null}
                    {pendingConnectionCreate ? <ConnectionCreateMenu pending={pendingConnectionCreate} onCreate={(type) => createConnectedNode(type, pendingConnectionCreate)} onClose={cancelPendingConnectionCreate} /> : null}
                    {nodeCreatePosition ? (
                        <NodeCreateMenu
                            position={nodeCreatePosition}
                            onCreate={(type) => {
                                createNode(type, nodeCreatePosition);
                                setNodeCreatePosition(null);
                            }}
                            onClose={() => setNodeCreatePosition(null)}
                        />
                    ) : null}
                </InfiniteCanvas>

                <CanvasNodeHoverToolbar
                    node={isNodeDragging || isNodeResizing || nodeImageSettingsOpen || expandedImageNodeIds.has(toolbarNode?.id || "") ? null : toolbarNode}
                    viewport={viewport}
                    extraTools={
                        toolbarNode
                            ? [
                                  ...buildNodeToolbarItems(toolbarNode),
                                  ...(toolbarNode.type === CanvasNodeType.Image && toolbarNode.metadata?.content
                                      ? [
                                            {
                                                id: "animate",
                                                title: t("canvas.nodeToolbar.animateTitle"),
                                                label: t("canvas.nodeToolbar.animate"),
                                                icon: <Sparkles className="size-4" />,
                                                onClick: () => animateImageNode(toolbarNode, t("canvas.videoOps.defaultAnimatePrompt")),
                                            },
                                        ]
                                      : []),
                              ]
                            : undefined
                    }
                    onKeep={keepNodeToolbar}
                    onLeave={hideNodeToolbar}
                    onInfo={(node) => setInfoNodeId(node.id)}
                    onDecreaseFont={(node) => handleFontSizeChange(node.id, Math.max(10, (node.metadata?.fontSize || 14) - 2))}
                    onIncreaseFont={(node) => handleFontSizeChange(node.id, Math.min(32, (node.metadata?.fontSize || 14) + 2))}
                    onToggleDialog={(node) => setDialogNodeId((current) => (current === node.id ? null : node.id))}
                    onGenerateImage={generateImageFromTextNode}
                    onUpload={(node) => handleUploadRequest(node.id)}
                    onDownload={downloadNodeImage}
                    onSaveAsset={(node) => void saveNodeAsset(node)}
                    onMaskEdit={(node) => setMaskEditNodeId(node.id)}
                    onCrop={(node) => setCropNodeId(node.id)}
                    onCompress={(node) => void compressImageNode(node)}
                    onSplit={(node) => setSplitNodeId(node.id)}
                    onFaceMesh={(node) => setFaceMeshNodeId(node.id)}
                    onFlipUpsideDown={(node) => void flipUpsideDownImageNode(node)}
                    onPortraitStyle={(node) => setPortraitStyleNodeId(node.id)}
                    onUpscale={(node) => setUpscaleNodeId(node.id)}
                    onSuperResolve={(node) => setSuperResolveNodeId(node.id)}
                    onAngle={(node) => setAngleNodeId(node.id)}
                    onViewImage={handleNodeViewImage}
                    onReversePrompt={createImageReversePromptNodes}
                    onRetry={(node) => void handleRetryNode(node)}
                    onCheckVideoStatus={handleNodeCheckVideoStatus}
                    onToggleFreeResize={(node) => toggleNodeFreeResize(node.id)}
                    onDelete={(node) => deleteNodes(new Set([node.id]))}
                />

                <CanvasToolbar
                    selectedCount={selectedNodeIds.size}
                    canvasTool={canvasTool}
                    canUndo={historyState.canUndo}
                    canRedo={historyState.canRedo}
                    backgroundMode={backgroundMode}
                    showImageInfo={showImageInfo}
                    toolsOpen={toolsDrawerOpen}
                    onAddImage={() => createNode(CanvasNodeType.Image)}
                    onAddVideo={() => createNode(CanvasNodeType.Video)}
                    onAddAudio={() => createNode(CanvasNodeType.Audio)}
                    onAddText={() => createNode(CanvasNodeType.Text)}
                    onAddConfig={() => createNode(CanvasNodeType.Config)}
                    onAddGroup={() => createNode(CanvasNodeType.Group)}
                    onAddDirector={() => createDirectorShot()}
                    onAddScript={() => createNode(CanvasNodeType.Script)}
                    onAddExtensionNode={(type) => createNode(type)}
                    onUndo={undoCanvas}
                    onRedo={redoCanvas}
                    onOpenAssets={() => setAssetManagerOpen(true)}
                    onOpenPrompts={() => setPromptsOpen(true)}
                    onOpenSkills={() => navigate("/skills")}
                    onOpenLogs={() => {
                        markLogsSeen();
                        setLogsOpen(true);
                    }}
                    onDelete={() => deleteNodes(new Set(selectedNodeIds))}
                    onCanvasToolChange={setCanvasTool}
                    onBackgroundModeChange={setBackgroundMode}
                    onShowImageInfoChange={setShowImageInfo}
                    onToolsOpenChange={setToolsDrawerOpen}
                />

                {isMiniMapOpen ? <Minimap nodes={nodes} viewport={viewport} viewportSize={size} onViewportChange={setViewport} /> : null}

                <CanvasZoomControls scale={viewport.k} onScaleChange={setZoomScale} onReset={resetViewport} onFit={() => setViewport(viewportToFitNodes(nodesRef.current, size))} onArrange={arrangeNodes} isMiniMapOpen={isMiniMapOpen} onToggleMiniMap={() => setIsMiniMapOpen((value) => !value)} />
                </>
                ) : (
                    <CloudUploadProgress />
                )}
                <CanvasToolsDrawer
                    open={toolsDrawerOpen}
                    onOpenChange={setToolsDrawerOpen}
                    onApplyPortraitStyle={applyPortraitStyleFromUpload}
                    onApplyDepthVideo={applyDepthVideoFromUpload}
                    onImportScript={importScriptNodes}
                />

                {contextMenu ? (
                    <CanvasNodeContextMenu
                        menu={contextMenu}
                        onClose={() => setContextMenu(null)}
                        onDuplicate={() => {
                            if (contextMenu.type !== "node") return;
                            duplicateNode(contextMenu.nodeId);
                            setContextMenu(null);
                        }}
                        onDelete={() => {
                            if (contextMenu.type === "node") {
                                deleteNodes(new Set([contextMenu.nodeId]));
                            } else {
                                deleteConnection(contextMenu.connectionId);
                            }
                            setContextMenu(null);
                        }}
                    />
                ) : null}

                <input ref={imageInputRef} type="file" multiple accept="image/*,video/*,audio/mpeg,audio/wav,audio/x-wav,.mp3,.wav" className="hidden" onChange={handleImageInputChange} />

                <CanvasNodeInfoModal node={infoNode} open={Boolean(infoNode)} onClose={() => setInfoNodeId(null)} />

                {cropNodeHasImage ? (
                    <CanvasNodeCropDialog
                        dataUrl={cropEditorUrl}
                        open={Boolean(cropNode)}
                        onClose={() => {
                            setCropNodeId(null);
                            setCropEditorUrl("");
                        }}
                        onConfirm={(crop) => void cropImageNode(cropNode!, crop)}
                    />
                ) : null}

                {maskEditNode?.metadata?.content ? (
                    <CanvasNodeMaskEditDialog dataUrl={maskEditNode.metadata.content} open={Boolean(maskEditNode)} onClose={() => setMaskEditNodeId(null)} onConfirm={(payload) => void maskEditImageNode(maskEditNode!, payload)} />
                ) : null}

                {splitNode?.metadata?.content ? <CanvasNodeSplitDialog dataUrl={splitNode.metadata.content} open={Boolean(splitNode)} onClose={() => setSplitNodeId(null)} onConfirm={(params) => void splitImageNode(splitNode!, params)} /> : null}

                {upscaleNode?.metadata?.content ? (
                    <CanvasNodeUpscaleDialog dataUrl={upscaleNode.metadata.content} open={Boolean(upscaleNode)} onClose={() => setUpscaleNodeId(null)} onConfirm={(params) => void upscaleImageNode(upscaleNode!, params)} />
                ) : null}

                {faceMeshNode?.metadata?.content ? (
                    <CanvasNodeFaceMeshDialog dataUrl={faceMeshNode.metadata.content} open={Boolean(faceMeshNode)} onClose={() => setFaceMeshNodeId(null)} onConfirm={(result) => void faceMeshImageNode(faceMeshNode!, result)} />
                ) : null}

                {portraitStyleNode?.metadata?.content ? (
                    <CanvasNodePortraitStyleDialog
                        dataUrl={portraitStyleNode.metadata.content}
                        open={Boolean(portraitStyleNode)}
                        onClose={() => setPortraitStyleNodeId(null)}
                        onConfirm={(payload) => void applyPortraitStyleNode(portraitStyleNode, payload)}
                    />
                ) : null}

                {depthVideoNode?.metadata?.content ? (
                    <CanvasNodeDepthVideoDialog
                        previewUrl={depthVideoNode.metadata.content}
                        mediaKind={depthVideoNode.type === CanvasNodeType.Video ? "video" : "image"}
                        open={Boolean(depthVideoNode)}
                        onClose={() => setDepthVideoNodeId(null)}
                        onConfirm={(payload) => applyDepthVideoNode(depthVideoNode, payload)}
                    />
                ) : null}

                <Modal title={t("canvas.projectPage.superResolve")} open={Boolean(superResolveNode?.metadata?.content)} centered footer={null} onCancel={() => setSuperResolveNodeId(null)}>
                    <div className="py-8 text-center text-base font-medium">{t("canvas.projectPage.notImplemented")}</div>
                </Modal>

                {angleNode?.metadata?.content ? <CanvasNodeAngleDialog dataUrl={angleNode.metadata.content} open={Boolean(angleNode)} onClose={() => setAngleNodeId(null)} onConfirm={(params) => void generateAngleNode(angleNode!, params)} /> : null}

                <Modal
                    title={t("canvas.projectPage.imageDetails")}
                    open={Boolean(previewContent)}
                    centered
                    onCancel={() => setPreviewNodeId(null)}
                    footer={null}
                    width="auto"
                    styles={{ body: { padding: 0, display: "flex", justifyContent: "center", alignItems: "center", maxHeight: "80vh" } }}
                >
                    {previewContent ? <img src={previewContent} alt={previewNode?.title || t("assets.kinds.image")} style={{ maxWidth: "100%", maxHeight: "80vh", objectFit: "contain" }} /> : null}
                </Modal>

                <Modal
                    title={t("canvas.projectPage.clearTitle")}
                    open={clearConfirmOpen}
                    centered
                    onCancel={() => setClearConfirmOpen(false)}
                    footer={
                        <>
                            <Button onClick={() => setClearConfirmOpen(false)}>{t("common.cancel")}</Button>
                            <Button danger type="primary" onClick={clearCanvas}>
                                {t("canvas.projectPage.clear")}
                            </Button>
                        </>
                    }
                >
                    <p className="text-sm opacity-60">{t("canvas.projectPage.clearDescription")}</p>
                </Modal>

                <CanvasAssetManagerModal open={assetManagerOpen} onInsert={handleAssetInsert} onClose={() => setAssetManagerOpen(false)} />
                <Drawer
                    open={promptsOpen}
                    onClose={() => setPromptsOpen(false)}
                    title={t("canvas.sidePanel.prompts")}
                    placement="right"
                    size={420}
                    destroyOnHidden
                    styles={{ body: { padding: 0, height: "100%", overflow: "hidden" } }}
                >
                    <div className="h-full min-h-0" style={{ color: theme.node.text }}>
                        <CanvasPromptsTab onInsert={handleAssetInsert} theme={theme} />
                    </div>
                </Drawer>
                <Drawer
                    open={logsOpen}
                    onClose={() => setLogsOpen(false)}
                    title={t("canvas.sidePanel.logs")}
                    placement="right"
                    size={420}
                    destroyOnHidden
                    styles={{ body: { padding: 0, height: "100%", overflow: "hidden" } }}
                >
                    <div className="h-full min-h-0" style={{ color: theme.node.text }}>
                        <CanvasLocalGenerationLogsTab onInsert={handleAssetInsert} theme={theme} />
                    </div>
                </Drawer>
                {directorNodeId && directorScene ? (
                    <Suspense fallback={<div className="fixed inset-0 z-[80] grid place-items-center" style={{ background: theme.canvas.background, color: theme.node.text }}>{t("canvas.director.loading")}</div>}>
                        <CanvasDirectorWorkbench
                            open
                            scene={directorScene}
                            projectId={projectId}
                            imageNodes={nodes.filter((node) => node.type === CanvasNodeType.Image && Boolean(node.metadata?.content))}
                            onboardingScope={projectId}
                            onClose={() => setDirectorNodeId(null)}
                            onChange={saveDirectorScene}
                            onApply={applyDirectorOutput}
                            onShouldCaptureCover={shouldCaptureCover}
                            onCaptureCover={captureDirectorCover}
                            onDeleteImageNode={(nodeId) => deleteNodes(new Set([nodeId]))}
                            onFlush={() => Promise.resolve()}
                        />
                    </Suspense>
                ) : null}
            </section>
            <Suspense fallback={null}>
                <AgentPanel />
            </Suspense>
        </main>
    );
}
