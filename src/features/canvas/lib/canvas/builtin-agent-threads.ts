import type { AgentChatItem } from "@canvas/stores/use-agent-store";
import type { CreativeThreadFocus } from "@canvas/lib/creative-harness/thread-focus";

export type BuiltinAgentThread = {
    id: string;
    title: string;
    updatedAt: number;
    messages: AgentChatItem[];
    /** Per-tab creative target — never a global singleton. */
    focus?: CreativeThreadFocus;
};

const STORAGE_PREFIX = "canvas-builtin-agent-threads:";
const MAX_THREADS = 40;
const ORPHAN_TOOL_STATUSES = new Set(["running", "in_progress", "inprogress", "started", "pending"]);

function storageKey(projectId: string) {
    return `${STORAGE_PREFIX}${projectId || "default"}`;
}

/**
 * AbortController dies on refresh/quit; persisted tool cards can stay `status: "running"`.
 * Mark those (and streaming assistant shells) as interrupted so the UI does not spin forever.
 */
export function finalizeInterruptedToolMessages(
    messages: AgentChatItem[],
    options?: { reasonText?: string; status?: string },
): AgentChatItem[] {
    const nextStatus = options?.status || "interrupted";
    const reasonText = options?.reasonText?.trim();
    let changed = false;
    const next = messages.map((item) => {
        if (item.streamId) {
            changed = true;
            const base = { ...item, streamId: undefined };
            if (item.role !== "tool") return base;
            return finalizeOneToolMessage(base, nextStatus, reasonText, () => {
                changed = true;
            });
        }
        if (item.role !== "tool") return item;
        return finalizeOneToolMessage(item, nextStatus, reasonText, () => {
            changed = true;
        });
    });
    return changed ? next : messages;
}

function finalizeOneToolMessage(
    item: AgentChatItem,
    nextStatus: string,
    reasonText: string | undefined,
    markChanged: () => void,
): AgentChatItem {
    if (!item.detail || typeof item.detail !== "object") return item;
    const detail = item.detail as Record<string, unknown>;
    const toolStatus = String(detail.status || "").toLowerCase();
    const subAgents = Array.isArray(detail.subAgents) ? detail.subAgents : undefined;
    let nextDetail = detail;
    let localChanged = false;

    if (ORPHAN_TOOL_STATUSES.has(toolStatus)) {
        nextDetail = { ...nextDetail, status: nextStatus };
        localChanged = true;
    }
    if (subAgents?.some((raw) => String((raw as { status?: string }).status || "").toLowerCase() === "running")) {
        nextDetail = {
            ...nextDetail,
            subAgents: subAgents.map((raw) => {
                const card = raw as Record<string, unknown>;
                if (String(card.status || "").toLowerCase() !== "running") return raw;
                return { ...card, status: "failed", error: card.error || "interrupted" };
            }),
        };
        localChanged = true;
    }
    if (!localChanged) return item;
    markChanged();
    const text = item.text?.trim() ? item.text : reasonText || item.text;
    return { ...item, text, detail: nextDetail };
}

/** Trim roles / stream / bulky tool payloads for localStorage. Does not change running→interrupted. */
function sanitizeMessagesForStorage(messages: AgentChatItem[]): AgentChatItem[] {
    return messages
        .filter((item) => item.role === "user" || item.role === "assistant" || item.role === "error" || item.role === "system" || item.role === "tool")
        .map(({ streamId: _streamId, ...item }) => {
            // Keep tool cards, but drop bulky result payloads from localStorage.
            if (item.role !== "tool" || !item.detail || typeof item.detail !== "object") return item;
            const detail = item.detail as {
                kind?: string;
                status?: string;
                name?: string;
                result?: unknown;
                subAgents?: unknown;
                builtin?: boolean;
            };
            if (detail.kind === "reasoning") {
                return { ...item, text: item.text.length > 6000 ? `${item.text.slice(0, 6000)}…` : item.text, detail: { kind: detail.kind, status: detail.status, builtin: detail.builtin } };
            }
            return {
                ...item,
                detail: {
                    kind: detail.kind,
                    status: detail.status,
                    name: detail.name,
                    ...(Array.isArray(detail.subAgents) ? { subAgents: detail.subAgents } : {}),
                },
            };
        });
}

export function loadBuiltinAgentThreads(projectId: string): BuiltinAgentThread[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = localStorage.getItem(storageKey(projectId));
        if (!raw) return [];
        const parsed = JSON.parse(raw) as BuiltinAgentThread[];
        if (!Array.isArray(parsed)) return [];
        let rewritten = false;
        const loaded = parsed
            .filter((item) => item && typeof item.id === "string" && Array.isArray(item.messages))
            .map((item) => {
                const trimmed = sanitizeMessagesForStorage(item.messages);
                const messages = finalizeInterruptedToolMessages(trimmed);
                if (messages !== trimmed) rewritten = true;
                return {
                    id: item.id,
                    title: typeof item.title === "string" && item.title.trim() ? item.title : "Untitled",
                    updatedAt: typeof item.updatedAt === "number" ? item.updatedAt : Date.now(),
                    messages,
                    focus: sanitizeFocus(item.focus),
                };
            })
            .sort((a, b) => b.updatedAt - a.updatedAt)
            .slice(0, MAX_THREADS);
        // Persist interrupted statuses so refresh settles storage, not only the in-memory view.
        if (rewritten) {
            try {
                localStorage.setItem(
                    storageKey(projectId),
                    JSON.stringify(
                        loaded.map((thread) => ({
                            ...thread,
                            messages: sanitizeMessagesForStorage(thread.messages),
                        })),
                    ),
                );
            } catch {
                // ignore quota
            }
        }
        return loaded;
    } catch {
        return [];
    }
}

export function saveBuiltinAgentThreads(projectId: string, threads: BuiltinAgentThread[]) {
    if (typeof window === "undefined") return;
    try {
        const next = threads
            .map((thread) => ({
                ...thread,
                messages: sanitizeMessagesForStorage(thread.messages),
            }))
            .sort((a, b) => b.updatedAt - a.updatedAt)
            .slice(0, MAX_THREADS);
        localStorage.setItem(storageKey(projectId), JSON.stringify(next));
    } catch {
        // Ignore quota / private mode failures.
    }
}

export function upsertBuiltinAgentThread(
    projectId: string,
    thread: BuiltinAgentThread,
    threads = loadBuiltinAgentThreads(projectId),
) {
    const previous = threads.find((item) => item.id === thread.id);
    const merged: BuiltinAgentThread = {
        ...thread,
        focus: thread.focus ?? previous?.focus,
    };
    const next = [merged, ...threads.filter((item) => item.id !== thread.id)];
    saveBuiltinAgentThreads(projectId, next);
    return next;
}

export function deleteBuiltinAgentThread(projectId: string, threadId: string) {
    const next = loadBuiltinAgentThreads(projectId).filter((item) => item.id !== threadId);
    saveBuiltinAgentThreads(projectId, next);
    return next;
}

function sanitizeFocus(focus: BuiltinAgentThread["focus"]): CreativeThreadFocus | undefined {
    if (!focus || typeof focus !== "object") return undefined;
    const next: CreativeThreadFocus = {};
    if (typeof focus.workId === "string" && focus.workId.trim()) next.workId = focus.workId.trim();
    if (typeof focus.chapterPath === "string" && focus.chapterPath.trim()) next.chapterPath = focus.chapterPath.trim();
    if (typeof focus.profileId === "string" && focus.profileId.trim()) next.profileId = focus.profileId.trim();
    return next.workId || next.chapterPath || next.profileId ? next : undefined;
}

export function patchBuiltinAgentThreadFocus(projectId: string, threadId: string, focus: CreativeThreadFocus) {
    const threads = loadBuiltinAgentThreads(projectId);
    const current = threads.find((item) => item.id === threadId);
    if (!current) return threads;
    return upsertBuiltinAgentThread(projectId, { ...current, focus: { ...current.focus, ...focus }, updatedAt: Date.now() });
}

export function titleFromMessages(messages: AgentChatItem[], fallback: string) {
    const firstUser = messages.find((item) => item.role === "user" && item.text.trim());
    if (!firstUser) return fallback;
    const text = firstUser.text.replace(/\s+/g, " ").trim();
    return text.length > 42 ? `${text.slice(0, 42)}…` : text;
}
