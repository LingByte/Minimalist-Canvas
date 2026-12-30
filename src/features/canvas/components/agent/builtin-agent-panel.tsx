import { useEffect, useMemo, useRef, useState } from "react";
import { App } from "antd";
import { MessageSquare, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";

import { AgentChatTimeline } from "./agent-chat";
import { AgentChatComposer } from "./agent-chat-composer";
import { AgentConversationTabs } from "./agent-conversation-tabs";
import { AgentPanelTabs } from "./agent-panel-tabs";
import { AgentWorkLanding } from "./agent-work-landing";
import { BuiltinAgentSkillsView } from "./builtin-agent-skills-view";
import { AgentFileChangesBar } from "./agent-file-changes-bar";
import { BriefCreateBookModal, type BriefCreateBookRequest } from "./brief-create-book-modal";
import { CreativeProductionMenu } from "./creative-production-bar";
import { ForecastCompareModal, type ForecastBranch } from "./forecast-compare-modal";
import { ReferenceNovelModal, type ReferenceNovelBindRequest } from "./reference-novel-modal";
import { RewriteWorkspaceModal } from "./rewrite-workspace-modal";
import { toolName } from "./agent-event-formatters";
import { deleteAgentToolIo, saveAgentToolIo, type AgentRunProgress } from "@canvas/lib/agent/agent-run-progress";
import { toMessageMention } from "@canvas/lib/agent/agent-node-mentions";
import { deleteAgentDocuments, isDocumentAttachment, saveAgentDocument } from "@canvas/lib/agent/agent-documents";
import { agentRetriesSpent, type AgentRetryStatus } from "@canvas/services/api/agent-request-retry";
import { BUILTIN_AGENT_MAX_TOOL_ROUNDS, runBuiltinAgentHarness } from "@canvas/lib/agent/builtin-agent-harness";
import { assertParsableDocument, DOCUMENT_ACCEPT, DocumentParseError, extractDocumentText } from "@canvas/lib/agent/document-text";
import {
    collectForcedProfileSkillGuidance,
    collectRoleSkillGuidance,
} from "@canvas/lib/agent/project-workspace-skills";
import {
    deleteBuiltinAgentThread,
    finalizeInterruptedToolMessages,
    loadBuiltinAgentThreads,
    titleFromMessages,
    upsertBuiltinAgentThread,
    type BuiltinAgentThread,
} from "@canvas/lib/canvas/builtin-agent-threads";
import type { ActionResult, CrewRoleId, HarnessActionId, SubAgentCard, SubAgentEvent } from "@canvas/lib/creative-harness";
import {
    applySubAgentEvent,
    chapterNumberFromPath,
    createTauriHarnessFileStore,
    loadCrewModelMapFromFiles,
    loadCrewModelMapLocal,
    mergeFocusFromActionResult,
    saveCrewModelMapLocal,
} from "@canvas/lib/creative-harness";
import { CREW_ROSTER } from "@canvas/lib/creative-harness/crew/roles";
import { useCanvasHost } from "@canvas/integration/canvas-host-context";
import { canvasThemes } from "@canvas/lib/canvas-theme";
import { readImageMeta } from "@canvas/lib/image-utils";
import { uploadToConfiguredObjectStorage } from "@canvas/lib/object-storage/client";
import { isObjectStorageConfigured } from "@canvas/lib/object-storage/types";
import { randomId } from "@canvas/lib/utils";
import { assertCanvasMediaUploadSize, MAX_CANVAS_UPLOAD_BYTES } from "@canvas/services/object-storage";
import { useAgentStore, type AgentAttachment, type AgentChatItem, type AgentModel, type AgentPanelTab } from "@canvas/stores/use-agent-store";
import { useBuiltinSkillStore } from "@canvas/stores/use-builtin-skill-store";
import { useProjectWorkspaceModeStore } from "@canvas/stores/use-project-workspace-mode-store";
import { useWorkspaceChangeStore } from "@canvas/stores/use-workspace-change-store";
import {
    encodeChannelModel,
    guessCapability,
    modelOptionName,
    selectableModelsByCapability,
    useConfigStore,
    useEffectiveConfig,
} from "@canvas/stores/use-config-store";
import { useThemeStore } from "@canvas/stores/use-theme-store";
import { isTauri } from "@canvas/services/fs-store";
import { SmartImage } from "@/components/smart-image";

const MAX_BUILTIN_ATTACHMENTS = 8;
const BUILTIN_ATTACHMENT_ACCEPT = `image/*,${DOCUMENT_ACCEPT}`;

/**
 * Built-in ReAct agent: Base URL + API Key, canvas tools, context, multi-turn local history.
 */
export function BuiltinAgentPanel() {
    const { message } = App.useApp();
    const { t, i18n } = useTranslation();
    const navigate = useNavigate();
    const { id: projectId = "default" } = useParams();
    const { logo } = useCanvasHost();
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const config = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const updateConfig = useConfigStore((state) => state.updateConfig);
    const { prompt, messages, activeTab, attachments } = useAgentStore();
    const setAgentState = useAgentStore((state) => state.setAgentState);
    const hasCanvas = useAgentStore((state) => Boolean(state.canvasContext));
    const objectStorage = useConfigStore((state) => state.objectStorage);
    const loadBuiltinSkills = useBuiltinSkillStore((state) => state.load);
    const builtinSkills = useBuiltinSkillStore((state) => state.skills);
    const selectedBuiltinName = useBuiltinSkillStore((state) => state.selectedName);
    const abortByThreadRef = useRef(new Map<string, AbortController>());
    const [threads, setThreads] = useState<BuiltinAgentThread[]>(() => loadBuiltinAgentThreads(projectId));
    const [activeThreadId, setActiveThreadId] = useState(() => {
        const loaded = loadBuiltinAgentThreads(projectId);
        return loaded[0]?.id || randomId();
    });
    const [runningThreadIds, setRunningThreadIds] = useState<Set<string>>(() => new Set());
    const [progressByThread, setProgressByThread] = useState<Record<string, AgentRunProgress | undefined>>({});
    const [retryByThread, setRetryByThread] = useState<Record<string, AgentRetryStatus | undefined>>({});
    const [crewModels, setCrewModels] = useState(() => loadCrewModelMapLocal(projectId));

    useEffect(() => {
        if (!isTauri()) return;
        void (async () => {
            const files = createTauriHarnessFileStore(projectId);
            const disk = await loadCrewModelMapFromFiles(files);
            if (Object.keys(disk).length) {
                setCrewModels(disk);
                saveCrewModelMapLocal(projectId, disk);
            }
        })();
    }, [projectId]);
    const activeThreadIdRef = useRef(activeThreadId);
    const threadsRef = useRef(threads);
    const hydratedRef = useRef(false);

    useEffect(() => {
        activeThreadIdRef.current = activeThreadId;
    }, [activeThreadId]);
    useEffect(() => {
        threadsRef.current = threads;
    }, [threads]);

    const activeBusy = runningThreadIds.has(activeThreadId);
    const activeRetry = retryByThread[activeThreadId];
    const activeProgress = progressByThread[activeThreadId];

    const textModels = useMemo(() => {
        const listed = selectableModelsByCapability(config, "text");
        if (listed.length) return listed;
        return config.channels.flatMap((channel) =>
            channel.models
                .filter((model) => model.capability === "text" || guessCapability(model.name) === "text")
                .map((model) => encodeChannelModel(channel.id, model.name)),
        );
    }, [config]);
    const textModel = useMemo(() => {
        if (config.textModel && textModels.includes(config.textModel)) return config.textModel;
        if (config.model && textModels.includes(config.model)) return config.model;
        return textModels[0] || "";
    }, [config.model, config.textModel, textModels]);
    const ready = Boolean(textModel) && isAiConfigReady(config, textModel);
    const workspaceMode = useProjectWorkspaceModeStore((state) => state.mode);

    useEffect(() => {
        const loaded = loadBuiltinAgentThreads(projectId);
        setThreads(loaded);
        const nextId = loaded[0]?.id || randomId();
        setActiveThreadId(nextId);
        setAgentState({
            messages: loaded[0]?.messages || [],
            prompt: "",
            canvasReferences: [],
            activeTab: "chat",
            connectError: "",
        });
        hydratedRef.current = true;
        void loadBuiltinSkills(true, projectId);
        setCrewModels(loadCrewModelMapLocal(projectId));
    }, [loadBuiltinSkills, projectId, setAgentState]);

    const isConfigOpen = useConfigStore((state) => state.isConfigOpen);
    useEffect(() => {
        if (isConfigOpen) return;
        setCrewModels(loadCrewModelMapLocal(projectId));
    }, [isConfigOpen, projectId]);
    useEffect(() => {
        if (workspaceMode !== "editor") return;
        const name = useBuiltinSkillStore.getState().selectedName;
        if (name === "longform-writing" || name === "novel-continuity") {
            useBuiltinSkillStore.getState().select("");
        }
    }, [workspaceMode]);

    useEffect(() => {
        if (!hydratedRef.current || activeBusy || !messages.length) return;
        const thread: BuiltinAgentThread = {
            id: activeThreadId,
            title: titleFromMessages(messages, t("agent.history.untitled")),
            updatedAt: Date.now(),
            messages,
            focus: threadsRef.current.find((item) => item.id === activeThreadId)?.focus,
        };
        setThreads(upsertBuiltinAgentThread(projectId, thread));
    }, [activeBusy, activeThreadId, messages, projectId, t]);

    useEffect(() => {
        if (!textModel) return;
        if (config.textModel === textModel) return;
        updateConfig("textModel", textModel);
        if (!config.model || !textModels.includes(config.model)) {
            updateConfig("model", textModel);
        }
    }, [config.model, config.textModel, textModel, textModels, updateConfig]);

    const composerModels = useMemo<AgentModel[]>(
        () =>
            textModels.map((value) => {
                const name = modelOptionName(value);
                return {
                    id: value,
                    model: value,
                    displayName: name,
                    defaultReasoningEffort: "medium" as const,
                    supportedReasoningEfforts: [],
                };
            }),
        [textModels],
    );

    useEffect(() => {
        setAgentState({
            connected: ready,
            enabled: ready,
            activity: ready ? (textModel ? modelOptionName(textModel) : "") : "",
            connectError: "",
        });
    }, [ready, setAgentState, textModel]);

    const markThreadRetry = (threadId: string, status: AgentRetryStatus | null) =>
        setRetryByThread((prev) => (status || prev[threadId] ? { ...prev, [threadId]: status || undefined } : prev));

    const markThreadProgress = (threadId: string, progress: AgentRunProgress | null) =>
        setProgressByThread((prev) => (progress || prev[threadId] ? { ...prev, [threadId]: progress || undefined } : prev));

    const markThreadRunning = (threadId: string, running: boolean) => {
        if (!running) {
            markThreadRetry(threadId, null);
            markThreadProgress(threadId, null);
        }
        setRunningThreadIds((prev) => {
            const next = new Set(prev);
            if (running) next.add(threadId);
            else next.delete(threadId);
            return next;
        });
    };

    const stopThread = (threadId: string) => {
        const controller = abortByThreadRef.current.get(threadId);
        controller?.abort();
        abortByThreadRef.current.delete(threadId);
        markThreadRunning(threadId, false);
        const latest =
            activeThreadIdRef.current === threadId
                ? useAgentStore.getState().messages
                : threadsRef.current.find((item) => item.id === threadId)?.messages || [];
        const settled = finalizeInterruptedToolMessages(latest, {
            reasonText: t("agent.message.interruptedByStop"),
            status: "interrupted",
        });
        writeThreadMessages(threadId, settled);
        if (activeThreadIdRef.current !== threadId) return;
        setAgentState({
            sending: false,
            waiting: false,
            messages: settled,
        });
    };

    const skillsForRole = (role: CrewRoleId) => {
        const pack = CREW_ROSTER.find((item) => item.id === role);
        return collectRoleSkillGuidance(builtinSkills, pack?.skillIds || []);
    };

    const patchSubAgent = (threadId: string, event: SubAgentEvent, toolId?: string) => {
        const latest =
            activeThreadIdRef.current === threadId
                ? useAgentStore.getState().messages
                : threadsRef.current.find((item) => item.id === threadId)?.messages || [];
        const target =
            (toolId && latest.find((item) => item.id === toolId)) ||
            [...latest].reverse().find(
                (item) => item.role === "tool" && (item.detail as { name?: string })?.name === "creative_execute",
            );
        if (!target) return;
        const detail = (target.detail && typeof target.detail === "object" ? target.detail : {}) as {
            subAgents?: SubAgentCard[];
        };
        const subAgents = applySubAgentEvent(detail.subAgents || [], event);
        writeThreadMessages(
            threadId,
            latest.map((item) => (item.id === target.id ? { ...item, detail: { ...detail, subAgents } } : item)),
        );
    };

    const persistThread = (threadId: string, nextMessages: AgentChatItem[]) => {
        if (!nextMessages.length) return;
        const thread: BuiltinAgentThread = {
            id: threadId,
            title: titleFromMessages(nextMessages, t("agent.history.untitled")),
            updatedAt: Date.now(),
            messages: nextMessages,
            focus: threadsRef.current.find((item) => item.id === threadId)?.focus,
        };
        setThreads(upsertBuiltinAgentThread(projectId, thread));
    };

    const writeThreadMessages = (threadId: string, nextMessages: AgentChatItem[]) => {
        persistThread(threadId, nextMessages);
        if (activeThreadIdRef.current === threadId) {
            setAgentState({ messages: nextMessages });
        }
    };

    const startNewThread = () => {
        persistThread(activeThreadId, useAgentStore.getState().messages);
        const nextId = randomId();
        setActiveThreadId(nextId);
        setAgentState({
            messages: [],
            prompt: "",
            attachments: [],
            canvasReferences: [],
            connectError: "",
            activeTab: "chat",
            sending: false,
            waiting: false,
        });
    };

    const resumeThread = (threadId: string) => {
        if (threadId === activeThreadId) {
            setAgentState({ activeTab: "chat" });
            return;
        }
        persistThread(activeThreadId, useAgentStore.getState().messages);
        const thread = threads.find((item) => item.id === threadId);
        const busy = runningThreadIds.has(threadId);
        setActiveThreadId(threadId);
        setAgentState({
            messages: thread?.messages || [],
            prompt: "",
            attachments: [],
            canvasReferences: [],
            connectError: "",
            activeTab: "chat",
            sending: busy,
            waiting: busy,
        });
    };

    const removeThread = (threadId: string) => {
        stopThread(threadId);
        const removed = readThreadMessages(threadId);
        deleteAgentDocuments(removed.flatMap((item) => item.attachments || []));
        deleteAgentToolIo(removed.filter((item) => (item.detail as { kind?: string } | undefined)?.kind === "builtin_tool").map((item) => item.id));
        const next = deleteBuiltinAgentThread(projectId, threadId);
        setThreads(next);
        if (threadId !== activeThreadId) return;
        const fallback = next[0];
        const nextId = fallback?.id || randomId();
        const busy = runningThreadIds.has(nextId);
        setActiveThreadId(nextId);
        setAgentState({
            messages: fallback?.messages || [],
            prompt: "",
            attachments: [],
            canvasReferences: [],
            connectError: "",
            activeTab: "chat",
            sending: busy,
            waiting: busy,
        });
    };

    const changeModel = (next: string) => {
        updateConfig("textModel", next);
        updateConfig("model", next);
    };

    const requireObjectStorage = () => {
        if (isObjectStorageConfigured(objectStorage)) return true;
        message.warning(t("agent.composer.objectStorageRequired"));
        openConfigDialog(false, "object-storage");
        return false;
    };

    const addAttachments = async (files: FileList | File[] | null) => {
        if (!files?.length) return;
        const prev = useAgentStore.getState().attachments;
        const room = Math.max(0, MAX_BUILTIN_ATTACHMENTS - prev.length);
        if (!room) {
            message.warning(t("agent.composer.attachmentLimit", { count: MAX_BUILTIN_ATTACHMENTS }));
            return;
        }
        const incoming = Array.from(files).slice(0, room);
        if (incoming.length < Array.from(files).length) {
            message.warning(t("agent.composer.attachmentLimit", { count: MAX_BUILTIN_ATTACHMENTS }));
        }
        const images = incoming.filter((file) => file.type.startsWith("image/"));
        const documents = incoming.filter((file) => !file.type.startsWith("image/"));
        const append = (added: AgentAttachment[]) => {
            if (added.length) setAgentState({ attachments: [...useAgentStore.getState().attachments, ...added].slice(0, MAX_BUILTIN_ATTACHMENTS) });
        };

        if (documents.length) {
            const hide = message.loading(t("agent.composer.document.reading"), 0);
            const parsed: AgentAttachment[] = [];
            try {
                for (const file of documents) {
                    try {
                        assertParsableDocument(file.name, file.size);
                        const content = await extractDocumentText(file.name, new Uint8Array(await file.arrayBuffer()));
                        const id = randomId();
                        await saveAgentDocument(id, content);
                        parsed.push({
                            id,
                            name: file.name,
                            type: file.type || "application/octet-stream",
                            size: file.size,
                            width: 0,
                            height: 0,
                            url: "",
                            dataUrl: "",
                            documentChars: content.length,
                        });
                    } catch (error) {
                        const code = error instanceof DocumentParseError ? error.code : "corrupt";
                        const suggestion = error instanceof DocumentParseError ? error.suggestion : "";
                        message.error(t(`agent.composer.document.${code}`, { name: file.name, suggestion }));
                    }
                }
            } finally {
                hide();
            }
            append(parsed);
        }

        if (!images.length || !requireObjectStorage()) return;
        const hide = message.loading(t("agent.composer.uploadingAttachments"), 0);
        try {
            const uploaded: AgentAttachment[] = [];
            for (const file of images) {
                assertCanvasMediaUploadSize(file.size, file.type, file.name, MAX_CANVAS_UPLOAD_BYTES);
                const result = await uploadToConfiguredObjectStorage(objectStorage, file, {
                    filename: file.name,
                    contentType: file.type || undefined,
                });
                let width = 0;
                let height = 0;
                if ((result.mimeType || file.type).startsWith("image/")) {
                    try {
                        const meta = await readImageMeta(result.accessUrl);
                        width = meta.width;
                        height = meta.height;
                    } catch {
                        // Vision meta is optional for chat attachments.
                    }
                }
                uploaded.push({
                    id: randomId(),
                    name: file.name,
                    type: result.mimeType || file.type || "application/octet-stream",
                    size: result.bytes || file.size,
                    width,
                    height,
                    url: result.accessUrl,
                    dataUrl: result.accessUrl,
                });
            }
            append(uploaded);
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("agent.composer.uploadFailed"));
        } finally {
            hide();
        }
    };

    const removeAttachment = (id: string) => {
        // A failed turn restores its attachments to the draft; history still needs those.
        if (!messages.some((item) => item.attachments?.some((attachment) => attachment.id === id))) {
            deleteAgentDocuments(useAgentStore.getState().attachments.filter((item) => item.id === id));
        }
        setAgentState({ attachments: useAgentStore.getState().attachments.filter((item) => item.id !== id) });
    };

    const readThreadMessages = (threadId: string, fallback: AgentChatItem[] = []) => {
        if (activeThreadIdRef.current === threadId) return useAgentStore.getState().messages;
        return threadsRef.current.find((item) => item.id === threadId)?.messages || fallback;
    };

    const recordPersistedPaths = useWorkspaceChangeStore((state) => state.recordPersistedPaths);

    const rememberFocus = (threadId: string, result: ActionResult) => {
        if (result.ok && result.persistedPaths?.length) {
            recordPersistedPaths(result.persistedPaths, result.actionId === "create_book" ? "added" : "modified");
        }
        const current = threadsRef.current.find((item) => item.id === threadId);
        const focus = mergeFocusFromActionResult(current?.focus, result);
        setThreads(
            upsertBuiltinAgentThread(projectId, {
                id: threadId,
                title: current?.title || t("agent.history.untitled"),
                updatedAt: Date.now(),
                messages: current?.messages || (activeThreadIdRef.current === threadId ? useAgentStore.getState().messages : []),
                focus,
            }),
        );
    };

    const [referenceModalOpen, setReferenceModalOpen] = useState(false);
    const [briefModalOpen, setBriefModalOpen] = useState(false);
    const [forecastModalOpen, setForecastModalOpen] = useState(false);
    const [forecastLoading, setForecastLoading] = useState(false);
    const [forecastBranches, setForecastBranches] = useState<ForecastBranch[]>([]);
    const [forecastError, setForecastError] = useState<string | null>(null);
    const [rewriteModalOpen, setRewriteModalOpen] = useState(false);
    const [rewriteLoading, setRewriteLoading] = useState(false);
    const [rewriteError, setRewriteError] = useState<string | null>(null);
    const [rewriteChapter, setRewriteChapter] = useState<number | undefined>();
    const [rewriteBefore, setRewriteBefore] = useState("");
    const [rewriteAfter, setRewriteAfter] = useState("");
    const [rewriteDiff, setRewriteDiff] = useState("");

    const focusChapterNumber = () => {
        const focus = threadsRef.current.find((item) => item.id === activeThreadId)?.focus;
        return chapterNumberFromPath(focus?.chapterPath);
    };

    const openRewritePreview = async (chapterNumber: number) => {
        setRewriteModalOpen(true);
        setRewriteLoading(true);
        setRewriteError(null);
        setRewriteChapter(chapterNumber);
        try {
            const files = createTauriHarnessFileStore(projectId);
            const { readRewriteWorkspace } = await import("@canvas/lib/creative-harness/rewrite-workspace");
            const staged = await readRewriteWorkspace(files, chapterNumber);
            if (!staged) {
                setRewriteError(t("agent.creative.rewriteEmpty"));
                setRewriteBefore("");
                setRewriteAfter("");
                setRewriteDiff("");
                return;
            }
            setRewriteBefore(staged.before);
            setRewriteAfter(staged.after);
            setRewriteDiff(staged.diff);
        } catch (error) {
            setRewriteError(error instanceof Error ? error.message : String(error));
        } finally {
            setRewriteLoading(false);
        }
    };

    const runForecastCompareFlow = async () => {
        setForecastModalOpen(true);
        setForecastLoading(true);
        setForecastError(null);
        setForecastBranches([]);
        try {
            const payload = await runExplicitCreativeAction("forecast_branches", { count: 3 });
            if (!payload?.ok) {
                setForecastError(payload?.error || t("agent.creative.forecastModalEmpty"));
                return;
            }
            const fromMeta = Array.isArray(payload.meta?.branches)
                ? (payload.meta.branches as ForecastBranch[])
                : [];
            if (fromMeta.length) {
                setForecastBranches(
                    fromMeta.map((b, i) => ({
                        id: String(b.id || i + 1),
                        title: b.title || t("agent.creative.forecastBranchFallback", { n: i + 1 }),
                        beats: b.beats,
                        characterDecisions: b.characterDecisions,
                        risks: b.risks,
                        intentFit: b.intentFit,
                    })),
                );
                return;
            }
            const files = createTauriHarnessFileStore(projectId);
            if (await files.exists(".minimalist/forecast/latest.json")) {
                const data = JSON.parse(await files.readText(".minimalist/forecast/latest.json")) as {
                    branches?: ForecastBranch[];
                };
                setForecastBranches(
                    (data.branches || []).map((b, i) => ({
                        id: String(b.id || i + 1),
                        title: b.title || t("agent.creative.forecastBranchFallback", { n: i + 1 }),
                        beats: b.beats,
                        characterDecisions: b.characterDecisions,
                        risks: b.risks,
                        intentFit: b.intentFit,
                    })),
                );
            } else {
                setForecastError(t("agent.creative.forecastModalEmpty"));
            }
        } catch (error) {
            setForecastError(error instanceof Error ? error.message : String(error));
        } finally {
            setForecastLoading(false);
        }
    };

    const handleProductionAction = (action: HarnessActionId) => {
        if (action === "create_book") {
            setBriefModalOpen(true);
            return;
        }
        if (action === "forecast_branches") {
            void runForecastCompareFlow();
            return;
        }
        if (
            action === "imitation_create" ||
            action === "fanfic_create" ||
            action === "continuation_import" ||
            action === "style_import"
        ) {
            setReferenceModalOpen(true);
            return;
        }
        if (action === "preview_rewrite_workspace") {
            const n = focusChapterNumber();
            if (!n) {
                message.warning(t("agent.creative.needChapterFocus"));
                return;
            }
            void openRewritePreview(n);
            return;
        }
        if (action === "rewrite_chapter" || action === "revise_chapter") {
            const n = focusChapterNumber();
            void runExplicitCreativeAction(action, n ? { chapterNumber: n } : undefined).then(async (payload) => {
                if (!payload?.ok || !payload.meta?.staged) return;
                const chapter = Number(payload.meta.chapterNumber) || n || focusChapterNumber();
                if (!chapter) return;
                void openRewritePreview(chapter);
            });
            return;
        }
        void runExplicitCreativeAction(action);
    };

    const runExplicitCreativeAction = async (
        action: HarnessActionId,
        extraArgs?: Record<string, unknown>,
    ): Promise<ActionResult | undefined> => {
        const runThreadId = activeThreadId;
        if (runningThreadIds.has(runThreadId) || !ready || !textModel) {
            if (!ready) {
                openConfigDialog(false, "channels");
                message.warning(t("agent.connect.configureAiFirst"));
            }
            return undefined;
        }
        const userMessage: AgentChatItem = {
            id: randomId(),
            role: "user",
            text: t("agent.creative.explicitUser", { action: t(`agent.creative.actions.${action}`, { defaultValue: action }) }),
            threadId: runThreadId,
        };
        const seeded = [...readThreadMessages(runThreadId, messages), userMessage];
        writeThreadMessages(runThreadId, seeded);
        markThreadRunning(runThreadId, true);
        if (activeThreadIdRef.current === runThreadId) {
            setAgentState({ sending: true, waiting: true, activeTab: "chat", prompt: "", canvasReferences: [] });
        }
        const toolId = randomId();
        const toolArgs = {
            action,
            args: {
                source: "explicit",
                ...(action === "revise_chapter" ? { mode: "polish" } : {}),
                ...(extraArgs || {}),
            },
        };
        writeThreadMessages(runThreadId, [
            ...seeded,
            { id: toolId, role: "tool", title: action, text: "", threadId: runThreadId, detail: { kind: "builtin_tool", name: "creative_execute", status: "running", arguments: toolArgs } },
        ]);
        try {
            const { executeBuiltinAgentTool } = await import("@canvas/lib/agent/builtin-agent-tools");
            const { formatHarnessError } = await import("@canvas/lib/creative-harness");
            // Create abort controller AFTER dynamic import so Strict Mode remount
            // between awaits cannot cancel a controller that was never started.
            const controller = new AbortController();
            abortByThreadRef.current.set(runThreadId, controller);
            const result = await executeBuiltinAgentTool(
                {
                    id: toolId,
                    name: "creative_execute",
                    arguments: JSON.stringify(toolArgs),
                },
                {
                    navigate,
                    runtime: {
                        projectId,
                        aiConfig: { ...config, model: textModel, textModel },
                        signal: controller.signal,
                        threadFocus: threadsRef.current.find((item) => item.id === runThreadId)?.focus,
                        crewModels,
                        skillsForRole,
                        onSubAgent: (event) => patchSubAgent(runThreadId, event, toolId),
                        onRetry: (status) => markThreadRetry(runThreadId, status),
                    },
                },
            );
            const payload = result.result as ActionResult | undefined;
            saveAgentToolIo(toolId, toolArgs, payload);
            if (payload?.ok) rememberFocus(runThreadId, payload);
            const locale = (i18n.language || "").startsWith("zh") ? "zh" : "en";
            const persistedPaths = payload?.persistedPaths || [];
            const summary = result.ok
                ? t("agent.creative.explicitOk", { count: persistedPaths.length }) +
                  ((payload?.observations || [])[0] ? `\n${(payload?.observations || [])[0]}` : "")
                : formatHarnessError(payload?.error || result.summary, locale);
            writeThreadMessages(runThreadId, [
                ...readThreadMessages(runThreadId, seeded),
            ].map((item) =>
                item.id === toolId
                    ? { ...item, text: result.summary, detail: { kind: "builtin_tool", name: "creative_execute", status: result.ok ? "completed" : "failed", arguments: toolArgs, result: payload } }
                    : item,
            ).concat(
                result.ok
                    ? [
                          {
                              id: randomId(),
                              role: "assistant" as const,
                              text: summary,
                              threadId: runThreadId,
                              detail: persistedPaths.length
                                  ? { kind: "persisted_paths", result: { persistedPaths } }
                                  : undefined,
                          },
                      ]
                    : [{ id: randomId(), role: "error" as const, text: summary, threadId: runThreadId }],
            ));
            return payload;
        } catch (error) {
            const latest = readThreadMessages(runThreadId, seeded);
            writeThreadMessages(
                runThreadId,
                finalizeInterruptedToolMessages(latest, {
                    reasonText: t("agent.message.interruptedByStop"),
                    status: "interrupted",
                }),
            );
            message.error(friendlyAgentError(error, t("agent.creative.explicitFailed")));
            return undefined;
        } finally {
            abortByThreadRef.current.delete(runThreadId);
            markThreadRunning(runThreadId, false);
            if (activeThreadIdRef.current === runThreadId) {
                setAgentState({ sending: false, waiting: false });
            }
        }
    };

    const sendPrompt = async (overrideText?: string) => {
        const runThreadId = activeThreadId;
        const text = (overrideText ?? prompt).trim();
        const promptForModel = text.replace(/\$[a-z0-9]+(?:-[a-z0-9]+)*/gi, "").replace(/[ \t]{2,}/g, " ").trim();
        const files = useAgentStore.getState().attachments;
        if (runningThreadIds.has(runThreadId)) return;
        const draft = useAgentStore.getState();
        const drafted = workspaceMode === "editor" ? [] : draft.canvasReferences.filter((item) => text.includes(`@${item.label}`));
        const liveIds = new Set(draft.canvasContext?.snapshot.nodes.map((node) => node.id) || []);
        const mentions = drafted.filter((item) => liveIds.has(item.nodeId));
        if (mentions.length !== drafted.length) {
            message.warning(t(mentions.length ? "agent.runtime.someCanvasReferencesMissing" : "agent.runtime.canvasReferencesMissing"));
            if (!mentions.length) return;
        }
        if (!promptForModel && !files.length) return;
        if (!ready || !textModel) {
            openConfigDialog(false, "channels");
            message.warning(t("agent.connect.configureAiFirst"));
            setAgentState({ activeTab: "chat" });
            return;
        }
        if (files.some((item) => !isDocumentAttachment(item)) && !requireObjectStorage()) return;

        const selectedSkill = useBuiltinSkillStore.getState().hiddenNames.includes(selectedBuiltinName) ? undefined : builtinSkills.find((skill) => skill.name === selectedBuiltinName);
        const displayText =
            promptForModel ||
            text ||
            t(files.some((item) => item.type.startsWith("image/")) ? "agent.runtime.imagesSent" : "agent.runtime.attachmentCount", {
                count: files.length,
            });
        const userMessage: AgentChatItem = {
            id: randomId(),
            role: "user",
            text: displayText,
            threadId: runThreadId,
            ...(mentions.length ? { canvasReferences: mentions.map(toMessageMention) } : {}),
            attachments: files.map(({ id, name, url, type, size, width, height, dataUrl, documentChars }) => ({
                id,
                name,
                url,
                type,
                size,
                width,
                height,
                dataUrl,
                ...(documentChars ? { documentChars } : {}),
            })),
            skill: selectedSkill
                ? { name: selectedSkill.name, path: selectedSkill.path, displayName: selectedSkill.name }
                : undefined,
        };
        const baseMessages = readThreadMessages(runThreadId, messages);
        const history = [...baseMessages]
            .filter((item) => item.role === "user" || item.role === "assistant")
            .map((item) => ({ role: item.role as "user" | "assistant", content: item.text, attachments: item.attachments, canvasReferences: item.canvasReferences }));

        const previous = abortByThreadRef.current.get(runThreadId);
        previous?.abort();
        const controller = new AbortController();
        abortByThreadRef.current.set(runThreadId, controller);
        markThreadRunning(runThreadId, true);

        const seeded = [...baseMessages, userMessage];
        writeThreadMessages(runThreadId, seeded);
        if (activeThreadIdRef.current === runThreadId) {
            setAgentState({
                prompt: "",
                attachments: [],
                canvasReferences: [],
                sending: true,
                waiting: true,
                connectError: "",
                activity: t("agent.panel.builtinStreaming"),
                activeTab: "chat",
            });
        } else {
            setAgentState({ prompt: "", attachments: [], canvasReferences: [] });
        }

        const patchThread = (mutator: (latest: AgentChatItem[]) => AgentChatItem[]) => {
            const latest =
                activeThreadIdRef.current === runThreadId
                    ? useAgentStore.getState().messages
                    : threadsRef.current.find((item) => item.id === runThreadId)?.messages || seeded;
            writeThreadMessages(runThreadId, mutator(latest));
        };

        try {
            const canvasContext = useAgentStore.getState().canvasContext;
            const harnessResult = await runBuiltinAgentHarness({
                config: { ...config, model: textModel, textModel },
                history,
                userText: promptForModel || text,
                attachments: files,
                canvasReferences: mentions,
                canvasContext,
                navigate,
                signal: controller.signal,
                projectId,
                workspaceMode,
                projectKind: undefined,
                threadFocus: threadsRef.current.find((item) => item.id === runThreadId)?.focus,
                profileSkillGuidance:
                    workspaceMode === "editor"
                        ? collectForcedProfileSkillGuidance(builtinSkills, "longform-novel", {
                              includeRecommended: false,
                          }).guidance
                        : undefined,
                crewModels,
                skillsForRole,
                handlers: {
                    onAssistantDelta: (assistantId, delta) => {
                        if (!delta.trim()) return;
                        patchThread((latest) => {
                            const exists = latest.some((item) => item.id === assistantId);
                            return exists
                                ? latest.map((item) =>
                                      item.id === assistantId
                                          ? { ...item, text: delta, streamId: assistantId, threadId: runThreadId }
                                          : item,
                                  )
                                : [
                                      ...latest,
                                      {
                                          id: assistantId,
                                          role: "assistant",
                                          text: delta,
                                          streamId: assistantId,
                                          threadId: runThreadId,
                                      },
                                  ];
                        });
                    },
                    onAssistantFinalize: (assistantId, finalText) => {
                        const trimmed = finalText.trim();
                        patchThread((latest) => {
                            if (!trimmed) return latest.filter((item) => item.id !== assistantId);
                            const exists = latest.some((item) => item.id === assistantId);
                            return exists
                                ? latest.map((item) =>
                                      item.id === assistantId
                                          ? { ...item, text: trimmed, streamId: undefined }
                                          : item,
                                  )
                                : [
                                      ...latest,
                                      {
                                          id: assistantId,
                                          role: "assistant",
                                          text: trimmed,
                                          threadId: runThreadId,
                                      },
                                  ];
                        });
                    },
                    onToolStart: (item) => {
                        patchThread((latest) => {
                            const cleaned = latest.filter((entry) => !(entry.role === "assistant" && !entry.text?.trim()));
                            return [...cleaned, { ...item, threadId: runThreadId }];
                        });
                        if (activeThreadIdRef.current === runThreadId) {
                            setAgentState({ activity: item.title || item.text });
                        }
                    },
                    onProgress: (progress) => {
                        if (!controller.signal.aborted) markThreadProgress(runThreadId, progress);
                    },
                    onReasoning: (id, thought, done) => {
                        if (controller.signal.aborted) return;
                        patchThread((latest) => {
                            if (!thought.trim()) return latest.filter((item) => item.id !== id);
                            const item: AgentChatItem = {
                                id,
                                role: "tool",
                                text: thought,
                                threadId: runThreadId,
                                streamId: done ? undefined : id,
                                detail: { kind: "reasoning", builtin: true, status: done ? "completed" : "running" },
                            };
                            if (latest.some((entry) => entry.id === id)) return latest.map((entry) => (entry.id === id ? item : entry));
                            // Keep the thought above the reply it led to.
                            const reply = latest.findIndex((entry) => `${entry.id}-reasoning` === id);
                            return reply < 0 ? [...latest, item] : [...latest.slice(0, reply), item, ...latest.slice(reply)];
                        });
                    },
                    onToolFinish: (itemId, patch) => {
                        const io = patch.detail as { arguments?: unknown; result?: unknown } | undefined;
                        if (io) saveAgentToolIo(itemId, io.arguments, io.result);
                        patchThread((latest) =>
                            latest.map((item) => {
                                if (item.id !== itemId) return item;
                                const prev = item.detail as { subAgents?: SubAgentCard[] } | undefined;
                                const incoming = patch.detail as { subAgents?: SubAgentCard[] } | undefined;
                                const detail =
                                    patch.detail && typeof patch.detail === "object"
                                        ? { ...patch.detail, subAgents: incoming?.subAgents || prev?.subAgents }
                                        : item.detail;
                                return { ...item, ...patch, detail };
                            }),
                        );
                        const detail = patch.detail as { name?: string; result?: ActionResult } | undefined;
                        if (detail?.name === "creative_execute" && detail.result?.ok) {
                            rememberFocus(runThreadId, detail.result);
                        }
                    },
                    onActivity: (value) => {
                        if (activeThreadIdRef.current === runThreadId) setAgentState({ activity: value });
                    },
                    onSubAgent: (event) => patchSubAgent(runThreadId, event),
                    onRetry: (status) => markThreadRetry(runThreadId, status),
                },
            });

            let finalized =
                activeThreadIdRef.current === runThreadId
                    ? useAgentStore.getState().messages
                    : threadsRef.current.find((item) => item.id === runThreadId)?.messages || seeded;

            if (harnessResult.toolsDisabled) {
                finalized = [
                    ...finalized,
                    {
                        id: randomId(),
                        role: "error",
                        text: t("agent.builtin.noToolsSupport"),
                        threadId: runThreadId,
                    },
                ];
            } else if (harnessResult.toolRounds >= BUILTIN_AGENT_MAX_TOOL_ROUNDS) {
                finalized = [
                    ...finalized,
                    {
                        id: randomId(),
                        role: "assistant",
                        text: t("agent.builtin.toolLimitReached", { count: BUILTIN_AGENT_MAX_TOOL_ROUNDS }),
                        threadId: runThreadId,
                    },
                ];
            }
            writeThreadMessages(runThreadId, finalized);
            if (activeThreadIdRef.current === runThreadId) {
                setAgentState({
                    sending: false,
                    waiting: false,
                    activity: textModel ? modelOptionName(textModel) : "",
                });
            }
        } catch (error) {
            const latest =
                activeThreadIdRef.current === runThreadId
                    ? useAgentStore.getState().messages
                    : threadsRef.current.find((item) => item.id === runThreadId)?.messages || seeded;
            if (controller.signal.aborted) {
                writeThreadMessages(
                    runThreadId,
                    finalizeInterruptedToolMessages(latest, {
                        reasonText: t("agent.message.interruptedByStop"),
                        status: "interrupted",
                    }),
                );
                if (activeThreadIdRef.current === runThreadId) {
                    setAgentState({ sending: false, waiting: false, activity: textModel ? modelOptionName(textModel) : "" });
                }
                return;
            }
            const reason = friendlyAgentError(error, t("apiErrors.networkRequestFailed"));
            const retries = agentRetriesSpent(error);
            const errText = retries ? t("agent.builtin.retriesExhausted", { error: reason, count: retries }) : reason;
            const cleaned = finalizeInterruptedToolMessages(
                latest.map((item) =>
                    item.role === "assistant" && isRawNetworkFailureText(item.text)
                        ? { ...item, text: t("agent.message.interruptedByNetwork") }
                        : item,
                ),
                { reasonText: t("agent.message.interruptedByNetwork"), status: "interrupted" },
            );
            const withError: AgentChatItem[] = [
                ...cleaned,
                { id: randomId(), role: "error", text: errText, threadId: runThreadId },
            ];
            writeThreadMessages(runThreadId, withError);
            if (activeThreadIdRef.current === runThreadId) {
                const draft = useAgentStore.getState();
                setAgentState({
                    sending: false,
                    waiting: false,
                    connectError: errText,
                    activity: t("agent.status.failed"),
                    ...(draft.prompt || draft.attachments.length ? {} : { prompt: text, attachments: files, canvasReferences: mentions }),
                });
            }
            message.error(errText);
        } finally {
            if (abortByThreadRef.current.get(runThreadId) === controller) {
                abortByThreadRef.current.delete(runThreadId);
            }
            markThreadRunning(runThreadId, false);
        }
    };

    useEffect(() => {
        const settleOpenThreads = (reasonText: string) => {
            for (const [threadId, controller] of abortByThreadRef.current.entries()) {
                controller.abort();
                const latest =
                    activeThreadIdRef.current === threadId
                        ? useAgentStore.getState().messages
                        : threadsRef.current.find((item) => item.id === threadId)?.messages || [];
                const settled = finalizeInterruptedToolMessages(latest, {
                    reasonText,
                    status: "interrupted",
                });
                persistThread(threadId, settled);
                if (activeThreadIdRef.current === threadId) {
                    setAgentState({ sending: false, waiting: false, messages: settled });
                }
                markThreadRunning(threadId, false);
            }
            abortByThreadRef.current.clear();
        };
        const onPageHide = () => settleOpenThreads(t("agent.message.interruptedBySession"));
        window.addEventListener("pagehide", onPageHide);
        return () => {
            window.removeEventListener("pagehide", onPageHide);
            // Only clear controllers on panel teardown — do not abort here (Strict Mode remount
            // used to cancel bind_reference_novel). pagehide + hydrate finalize cover refresh/quit.
            abortByThreadRef.current.clear();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- mount/teardown for this panel instance
    }, []);

    const conversationTabs = useMemo(() => {
        const listed = [...threads];
        if (!listed.some((item) => item.id === activeThreadId)) {
            listed.unshift({
                id: activeThreadId,
                title: t("agent.runtime.newConversation"),
                updatedAt: Date.now(),
                messages: [],
            });
        }
        // Keep active near the front, then recent.
        return listed
            .sort((a, b) => {
                if (a.id === activeThreadId) return -1;
                if (b.id === activeThreadId) return 1;
                return b.updatedAt - a.updatedAt;
            })
            .slice(0, 12)
            .map((thread) => ({
                id: thread.id,
                title:
                    thread.id === activeThreadId && messages.length
                        ? titleFromMessages(messages, thread.title || t("agent.runtime.newConversation"))
                        : thread.title || t("agent.runtime.newConversation"),
                running: runningThreadIds.has(thread.id),
            }));
    }, [activeThreadId, messages, runningThreadIds, t, threads]);
    const panelTab: AgentPanelTab = activeTab === "skills" ? "skills" : "chat";

    return (
        <>
            <AgentPanelTabs
                value={panelTab}
                theme={theme}
                center={
                    panelTab === "chat" ? (
                        <AgentConversationTabs
                            tabs={conversationTabs}
                            activeId={activeThreadId}
                            theme={theme}
                            onSelect={resumeThread}
                            onClose={removeThread}
                            onNew={startNewThread}
                        />
                    ) : (
                        <div className="min-w-0 flex-1 truncate px-1 text-sm font-medium">
                            {t("agent.panel.skills")}
                        </div>
                    )
                }
                items={[]}
                onChange={() => undefined}
                right={
                    <nav className="flex items-center gap-0.5 text-sm" role="tablist" aria-label={t("agent.panel.content")}>
                        {(
                            [
                                { value: "chat" as const, label: t("agent.panel.chat"), icon: <MessageSquare className="size-3.5" /> },
                                {
                                    value: "skills" as const,
                                    label: t("agent.panel.skills"),
                                    icon: <Sparkles className="size-3.5" />,
                                    count: builtinSkills.length || undefined,
                                },
                            ] as const
                        ).map((item) => {
                            const active = panelTab === item.value;
                            return (
                                <button
                                    key={item.value}
                                    type="button"
                                    role="tab"
                                    aria-selected={active}
                                    className="inline-flex h-9 items-center gap-1 rounded-lg px-2.5 transition"
                                    style={{
                                        background: active ? theme.toolbar.activeBg : "transparent",
                                        color: active ? theme.node.text : theme.node.muted,
                                        fontWeight: active ? 600 : 400,
                                    }}
                                    onClick={() => setAgentState({ activeTab: item.value })}
                                >
                                    {item.icon}
                                    <span className="hidden @[420px]:inline">{item.label}</span>
                                    {"count" in item && item.count ? (
                                        <span className="text-[10px] tabular-nums opacity-60">{item.count > 99 ? "99+" : item.count}</span>
                                    ) : null}
                                </button>
                            );
                        })}
                    </nav>
                }
            />

            {panelTab === "skills" ? (
                <BuiltinAgentSkillsView />
            ) : (
                <>
                    <AgentChatTimeline
                        theme={theme}
                        pendingTool={null}
                        pendingApprovals={[]}
                        sending={activeBusy}
                        waiting={activeBusy}
                        liveStatus={
                            activeProgress
                                ? {
                                      startedAt: activeProgress.startedAt,
                                      preview: activeProgress.preview,
                                      active: activeProgress.phase !== "waiting",
                                      text:
                                          activeProgress.phase === "preparing"
                                              ? t("agent.builtin.progress.preparing", { tool: toolName(activeProgress.tool || "") })
                                              : t(`agent.builtin.progress.${activeProgress.phase}`),
                                      detail:
                                          activeProgress.phase !== "preparing"
                                              ? undefined
                                              : [
                                                    activeProgress.items ? t("agent.builtin.progress.items", { count: activeProgress.items }) : "",
                                                    activeProgress.chars ? t("agent.builtin.progress.chars", { count: activeProgress.chars }) : "",
                                                ].filter(Boolean).join(" · "),
                                  }
                                : undefined
                        }
                        retryStatus={
                            activeRetry
                                ? {
                                      key: `retry-${activeRetry.attempt}`,
                                      text: t("agent.builtin.retrying", { attempt: activeRetry.attempt, max: activeRetry.maxRetries }),
                                      detail: retryDetail(activeRetry.error, t("apiErrors.networkRequestFailed")),
                                  }
                                : undefined
                        }
                        onRejectTool={() => undefined}
                        onApproveTool={() => undefined}
                        onApprovalDecision={() => undefined}
                        emptyState={
                            <AgentWorkLanding
                                variant={workspaceMode === "editor" ? "work" : "canvas"}
                                ready={ready}
                                logo={logo}
                                theme={theme}
                                onPickSuggestion={(text) => setAgentState({ prompt: text, activeTab: "chat" })}
                                onOpenConfig={() => openConfigDialog(false, "channels")}
                            />
                        }
                    />
                    <div
                        className="shrink-0 border-t px-2 pb-2 pt-2"
                        style={{ borderColor: `${theme.node.stroke}40`, background: theme.canvas.background }}
                    >
                        {workspaceMode === "editor" ? <AgentFileChangesBar projectId={projectId} theme={theme} /> : null}
                        <div
                            className="rounded-2xl border"
                            style={{ borderColor: theme.node.stroke, background: theme.toolbar.panel }}
                        >
                            <AgentChatComposer
                                nodeMentions={workspaceMode === "editor" ? "off" : "nodes"}
                                prompt={prompt}
                                attachments={attachments.map(({ id, name, url, type }) => ({ id, name, url, type }))}
                                disabled={!ready}
                                sending={activeBusy}
                                placeholder={
                                    ready
                                        ? workspaceMode === "editor"
                                            ? t("agent.panel.placeholderWork")
                                            : t(hasCanvas ? "agent.panel.placeholderNodeMention" : "agent.panel.placeholderBuiltinMention")
                                        : t("agent.connect.configureAiFirst")
                                }
                                theme={theme}
                                models={composerModels}
                                model={textModel || composerModels[0]?.model}
                                onModelChange={changeModel}
                                onPromptChange={(next) => setAgentState({ prompt: next })}
                                onSubmit={() => void sendPrompt()}
                                onStop={() => stopThread(activeThreadId)}
                                onAddFiles={addAttachments}
                                accept={BUILTIN_ATTACHMENT_ACCEPT}
                                onRemoveAttachment={removeAttachment}
                                left={
                                    workspaceMode === "editor" ? (
                                        <CreativeProductionMenu
                                            theme={theme}
                                            disabled={!ready || activeBusy}
                                            onAction={handleProductionAction}
                                            onOpenCrewSettings={() => openConfigDialog(false, "creative")}
                                            onOpenReferenceLibrary={() => setReferenceModalOpen(true)}
                                        />
                                    ) : null
                                }
                            />
                            <ReferenceNovelModal
                                open={referenceModalOpen}
                                onCancel={() => setReferenceModalOpen(false)}
                                onConfirm={(req: ReferenceNovelBindRequest) => {
                                    setReferenceModalOpen(false);
                                    void runExplicitCreativeAction("bind_reference_novel", {
                                        libraryPath: req.libraryPath,
                                        purpose: req.purpose,
                                        title: req.title,
                                        maxChapters: req.maxChapters,
                                        fanficMode: req.fanficMode,
                                        strategy: req.strategy,
                                        fullIndex: req.fullIndex,
                                    });
                                }}
                            />
                            <BriefCreateBookModal
                                open={briefModalOpen}
                                onCancel={() => setBriefModalOpen(false)}
                                onConfirm={(req: BriefCreateBookRequest) => {
                                    setBriefModalOpen(false);
                                    void runExplicitCreativeAction("create_book", {
                                        title: req.title,
                                        genre: req.genre,
                                        brief: req.brief,
                                    });
                                }}
                            />
                            <ForecastCompareModal
                                open={forecastModalOpen}
                                theme={theme}
                                loading={forecastLoading}
                                branches={forecastBranches}
                                error={forecastError}
                                onCancel={() => setForecastModalOpen(false)}
                                onSelect={(branchId) => {
                                    setForecastModalOpen(false);
                                    void runExplicitCreativeAction("select_forecast_branch", { branchId });
                                }}
                            />
                            <RewriteWorkspaceModal
                                open={rewriteModalOpen}
                                theme={theme}
                                loading={rewriteLoading}
                                chapterNumber={rewriteChapter}
                                before={rewriteBefore}
                                after={rewriteAfter}
                                diff={rewriteDiff}
                                error={rewriteError}
                                onCancel={() => setRewriteModalOpen(false)}
                                onCommit={() => {
                                    if (!rewriteChapter) return;
                                    setRewriteModalOpen(false);
                                    void runExplicitCreativeAction("commit_rewrite_workspace", {
                                        chapterNumber: rewriteChapter,
                                    });
                                }}
                                onDiscard={() => {
                                    if (!rewriteChapter) return;
                                    setRewriteModalOpen(false);
                                    void runExplicitCreativeAction("discard_rewrite_workspace", {
                                        chapterNumber: rewriteChapter,
                                    });
                                }}
                            />
                        </div>
                    </div>
                </>
            )}
        </>
    );
}

function isRawNetworkFailureText(text?: string) {
    const value = (text || "").trim().toLowerCase();
    if (!value) return false;
    return (
        value === "load failed" ||
        value.includes("network connection was lost") ||
        value.includes("failed to fetch") ||
        value.includes("networkerror") ||
        value.includes("err_network")
    );
}

function retryDetail(error: string, fallback: string) {
    // Gateway failures often arrive as a whole HTML page.
    if (/<(!doctype|html|head|body)/i.test(error)) return error.match(/<title>([^<]*)<\/title>/i)?.[1]?.trim() || fallback;
    const text = friendlyAgentError(error, fallback);
    return text.length > 160 ? `${text.slice(0, 160)}…` : text;
}

function friendlyAgentError(error: unknown, fallback: string) {
    const raw = error instanceof Error ? error.message : String(error || "");
    if (isRawNetworkFailureText(raw)) return fallback;
    return raw || fallback;
}
