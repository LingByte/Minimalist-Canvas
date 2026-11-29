import { LoaderCircle, Plus, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { CanvasTheme } from "@canvas/lib/canvas-theme";

export type AgentConversationTabItem = {
    id: string;
    title: string;
    running?: boolean;
};

/**
 * Horizontal conversation tabs (Cursor/ChatGPT-style) for switching agent sessions.
 */
export function AgentConversationTabs({
    tabs,
    activeId,
    theme,
    onSelect,
    onClose,
    onNew,
    disableNew,
}: {
    tabs: AgentConversationTabItem[];
    activeId: string;
    theme: CanvasTheme;
    onSelect: (id: string) => void;
    onClose: (id: string) => void;
    onNew: () => void;
    disableNew?: boolean;
}) {
    const { t } = useTranslation();

    return (
        <div className="flex min-w-0 flex-1 items-center gap-1">
            <div className="thin-scrollbar flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
                {tabs.map((tab) => {
                    const active = tab.id === activeId;
                    return (
                        <div
                            key={tab.id}
                            className="group flex h-8 max-w-[148px] shrink-0 items-center gap-1 rounded-lg px-2 transition"
                            style={{
                                background: active ? theme.toolbar.activeBg : "transparent",
                                color: active ? theme.node.text : theme.node.muted,
                            }}
                        >
                            <button
                                type="button"
                                className="flex min-w-0 flex-1 items-center gap-1 text-left"
                                onClick={() => onSelect(tab.id)}
                                title={tab.title}
                            >
                                {tab.running ? (
                                    <LoaderCircle className="size-3 shrink-0 animate-spin opacity-70" aria-hidden />
                                ) : null}
                                <span className="min-w-0 truncate text-xs font-medium leading-4">{tab.title}</span>
                            </button>
                            <button
                                type="button"
                                className={`grid size-5 shrink-0 place-items-center rounded-md transition ${
                                    active ? "opacity-70" : "opacity-0 group-hover:opacity-70"
                                } hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/15`}
                                aria-label={t("agent.history.deleteCount", { count: 1 })}
                                onClick={(event) => {
                                    event.stopPropagation();
                                    onClose(tab.id);
                                }}
                            >
                                <X className="size-3" />
                            </button>
                        </div>
                    );
                })}
            </div>
            <button
                type="button"
                className="grid size-8 shrink-0 place-items-center rounded-lg transition hover:bg-black/[.06] dark:hover:bg-white/[.08]"
                style={{ color: theme.node.text }}
                aria-label={t("agent.history.newThread")}
                title={t("agent.history.newThread")}
                disabled={disableNew}
                onClick={onNew}
            >
                <Plus className="size-3.5 opacity-70" />
            </button>
        </div>
    );
}
