import { useEffect, useMemo, useState } from "react";
import { App } from "antd";
import { ChevronRight, Edit3, FilePlus2, Trash2, Undo2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { CanvasTheme } from "@canvas/lib/canvas-theme";
import { listWorkspaceGitChanges, undoWorkspaceGitChanges } from "@canvas/lib/project-workspace-git";
import { useProjectWorkspaceModeStore } from "@canvas/stores/use-project-workspace-mode-store";
import { useWorkspaceChangeStore, type WorkspaceChangeFile } from "@canvas/stores/use-workspace-change-store";

function kindIcon(kind: WorkspaceChangeFile["kind"]) {
    if (kind === "added") return <FilePlus2 className="size-3.5 shrink-0 opacity-70" />;
    if (kind === "deleted") return <Trash2 className="size-3.5 shrink-0 opacity-70" />;
    return <Edit3 className="size-3.5 shrink-0 opacity-70" />;
}

export function AgentFileChangesBar({
    projectId,
    theme,
}: {
    projectId: string;
    theme: CanvasTheme;
}) {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const files = useWorkspaceChangeStore((state) => state.files);
    const setFiles = useWorkspaceChangeStore((state) => state.setFiles);
    const clear = useWorkspaceChangeStore((state) => state.clear);
    const bindProject = useWorkspaceChangeStore((state) => state.bindProject);
    const openWorkspaceFile = useProjectWorkspaceModeStore((state) => state.openWorkspaceFile);
    const [expanded, setExpanded] = useState(false);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        bindProject(projectId);
    }, [bindProject, projectId]);

    useEffect(() => {
        let cancelled = false;
        const refresh = async () => {
            const next = await listWorkspaceGitChanges(projectId);
            if (cancelled) return;
            setFiles(next);
        };
        void refresh();
        const timer = window.setInterval(() => void refresh(), 8000);
        return () => {
            cancelled = true;
            window.clearInterval(timer);
        };
    }, [projectId, setFiles]);

    const fileRows = useMemo(() => files.filter((file) => file.path && !file.path.endsWith("/")), [files]);

    const totals = useMemo(
        () =>
            fileRows.reduce(
                (acc, file) => ({
                    additions: acc.additions + Number(file.additions || 0),
                    deletions: acc.deletions + Number(file.deletions || 0),
                }),
                { additions: 0, deletions: 0 },
            ),
        [fileRows],
    );

    if (!fileRows.length) return null;

    const undoAll = async () => {
        setBusy(true);
        try {
            const result = await undoWorkspaceGitChanges(
                projectId,
                fileRows.map((file) => file.path),
            );
            if (!result.ok) {
                message.error(result.error || t("agent.changes.undoFailed"));
                return;
            }
            clear();
            const next = await listWorkspaceGitChanges(projectId);
            setFiles(next);
            message.success(t("agent.changes.undoDone"));
        } finally {
            setBusy(false);
        }
    };

    const review = () => {
        setExpanded(true);
        const first = fileRows.find((file) => file.kind !== "deleted") || fileRows[0];
        if (first) openWorkspaceFile(first.path);
    };

    return (
        <div
            className="mb-2 overflow-hidden rounded-xl border"
            style={{ borderColor: theme.node.stroke, background: theme.toolbar.panel, color: theme.node.text }}
        >
            <div className="flex items-center gap-2 px-2.5 py-1.5 text-xs">
                <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    onClick={() => setExpanded((value) => !value)}
                >
                    <ChevronRight className={`size-3.5 shrink-0 opacity-60 transition ${expanded ? "rotate-90" : ""}`} />
                    <span className="truncate font-medium">
                        {t("agent.changes.filesCount", { count: fileRows.length })}
                    </span>
                    {totals.additions ? (
                        <span className="font-mono text-[10px] text-emerald-600">+{totals.additions}</span>
                    ) : null}
                    {totals.deletions ? (
                        <span className="font-mono text-[10px] text-red-500">-{totals.deletions}</span>
                    ) : null}
                </button>
                <button
                    type="button"
                    className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] transition hover:bg-black/5 disabled:opacity-40 dark:hover:bg-white/10"
                    style={{ color: theme.node.muted }}
                    disabled={busy}
                    onClick={() => void undoAll()}
                >
                    <Undo2 className="size-3.5" />
                    {t("agent.changes.undoAll")}
                </button>
                <button
                    type="button"
                    className="inline-flex h-7 items-center rounded-md px-2.5 text-[11px] font-medium"
                    style={{ background: theme.toolbar.activeBg, color: theme.node.text }}
                    onClick={review}
                >
                    {t("agent.changes.review")}
                </button>
            </div>

            {expanded ? (
                <div className="max-h-40 overflow-y-auto border-t px-1.5 py-1.5" style={{ borderColor: `${theme.node.stroke}55` }}>
                    {fileRows.map((file) => (
                        <button
                            key={`${file.kind}:${file.path}`}
                            type="button"
                            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[11px] transition hover:bg-black/5 dark:hover:bg-white/10"
                            onClick={() => {
                                if (file.kind !== "deleted") openWorkspaceFile(file.path);
                            }}
                        >
                            {kindIcon(file.kind)}
                            <span className="min-w-0 flex-1 truncate font-mono">{file.path}</span>
                            <span className="shrink-0 font-mono text-[10px] tabular-nums">
                                {Number(file.additions || 0) > 0 ? (
                                    <span className="text-emerald-600">+{file.additions}</span>
                                ) : null}
                                {Number(file.deletions || 0) > 0 ? (
                                    <span className="ml-1 text-red-500">-{file.deletions}</span>
                                ) : null}
                            </span>
                        </button>
                    ))}
                </div>
            ) : null}
        </div>
    );
}
