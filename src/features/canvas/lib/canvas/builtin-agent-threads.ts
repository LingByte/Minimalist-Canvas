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

function storageKey(projectId: string) {
    return `${STORAGE_PREFIX}${projectId || "default"}`;
}

function sanitizeMessages(messages: AgentChatItem[]): AgentChatItem[] {
    return messages
        .filter((item) => item.role === "user" || item.role === "assistant" || item.role === "error" || item.role === "system" || item.role === "tool")
        .map(({ streamId: _streamId, ...item }) => {
            // Keep tool cards, but drop bulky result payloads from localStorage.
            if (item.role !== "tool" || !item.detail || typeof item.detail !== "object") return item;
            const detail = item.detail as { kind?: string; status?: string; name?: string; result?: unknown };
            return {
                ...item,
                detail: {
                    kind: detail.kind,
                    status: detail.status,
                    name: detail.name,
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
        return parsed
            .filter((item) => item && typeof item.id === "string" && Array.isArray(item.messages))
            .map((item) => ({
                id: item.id,
                title: typeof item.title === "string" && item.title.trim() ? item.title : "Untitled",
                updatedAt: typeof item.updatedAt === "number" ? item.updatedAt : Date.now(),
                messages: sanitizeMessages(item.messages),
                focus: sanitizeFocus(item.focus),
            }))
            .sort((a, b) => b.updatedAt - a.updatedAt)
            .slice(0, MAX_THREADS);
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
                messages: sanitizeMessages(thread.messages),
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
