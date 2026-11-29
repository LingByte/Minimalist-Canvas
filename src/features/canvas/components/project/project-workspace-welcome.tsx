import { useEffect, useMemo, useState } from "react";
import { App } from "antd";
import { Briefcase, FolderTree, GitBranch, Globe, SquareTerminal } from "lucide-react";
import { useTranslation } from "react-i18next";

import { canvasWorkspaceDir, isTauri } from "@canvas/services/fs-store";
import { readWorkspaceTextFile, resolveWorkspaceAbsolutePath } from "@canvas/lib/project-workspace-fs";

function shortenPath(path: string, max = 42) {
    const normalized = path.replace(/\\/g, "/");
    if (normalized.length <= max) return normalized;
    return `…${normalized.slice(-(max - 1))}`;
}

export function ProjectWorkspaceWelcome({
    projectId,
    title,
    onBrowseFiles,
    onOpenFolder,
    onOpenFile,
}: {
    projectId: string;
    title: string;
    onBrowseFiles?: () => void;
    onOpenFolder?: () => void;
    onOpenFile?: (path: string) => void;
}) {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const [workspacePath, setWorkspacePath] = useState("");
    const [hasGit, setHasGit] = useState(false);
    const [openingTerminal, setOpeningTerminal] = useState(false);

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            if (!isTauri()) return;
            try {
                const dir = await canvasWorkspaceDir(projectId);
                if (cancelled) return;
                setWorkspacePath(dir);
                const gitPath = await resolveWorkspaceAbsolutePath(projectId, ".git");
                const { exists } = await import("@tauri-apps/plugin-fs");
                setHasGit(await exists(gitPath));
            } catch {
                if (!cancelled) setWorkspacePath("");
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [projectId]);

    const tools = useMemo(
        () =>
            [
                {
                    id: "browse",
                    icon: FolderTree,
                    title: t("canvas.editor.tools.browseTitle"),
                    description: t("canvas.editor.tools.browseDesc"),
                    onClick: () => onBrowseFiles?.(),
                },
                {
                    id: "diff",
                    icon: GitBranch,
                    title: t("canvas.editor.tools.diffTitle"),
                    description: t("canvas.editor.tools.diffDesc"),
                    onClick: () => {
                        void (async () => {
                            const candidates = [".minimalist/harness/status.md", ".minimalist/project.json", "README.md"];
                            for (const path of candidates) {
                                try {
                                    await readWorkspaceTextFile(projectId, path);
                                    onOpenFile?.(path);
                                    return;
                                } catch {
                                    // try next
                                }
                            }
                            message.info(t("canvas.editor.tools.diffEmpty"));
                            onBrowseFiles?.();
                        })();
                    },
                },
                {
                    id: "terminal",
                    icon: SquareTerminal,
                    title: t("canvas.editor.tools.terminalTitle"),
                    description: t("canvas.editor.tools.terminalDesc"),
                    onClick: () => {
                        void (async () => {
                            if (!isTauri()) {
                                message.info(t("canvas.editor.tools.desktopOnly"));
                                return;
                            }
                            setOpeningTerminal(true);
                            try {
                                const { invoke } = await import("@tauri-apps/api/core");
                                const cwd = workspacePath || (await canvasWorkspaceDir(projectId));
                                await invoke("open_codex_terminal", { cwd });
                                message.success(t("agent.connect.terminalOpened"));
                            } catch (error) {
                                const raw = String(error instanceof Error ? error.message : error);
                                const missing =
                                    raw.includes("CODEX_NOT_INSTALLED") ||
                                    /os error 2|enoent|no such file or directory|codex not found/i.test(raw);
                                message.error(missing ? t("agent.connect.codexNotInstalled") : raw);
                            } finally {
                                setOpeningTerminal(false);
                            }
                        })();
                    },
                },
                {
                    id: "browser",
                    icon: Globe,
                    title: t("canvas.editor.tools.browserTitle"),
                    description: t("canvas.editor.tools.browserDesc"),
                    onClick: () => {
                        void (async () => {
                            try {
                                if (isTauri()) {
                                    const { openUrl } = await import("@tauri-apps/plugin-opener");
                                    await openUrl(window.location.origin || "http://localhost:1420/");
                                    return;
                                }
                                window.open(window.location.origin || "/", "_blank", "noopener,noreferrer");
                            } catch (error) {
                                message.error(error instanceof Error ? error.message : String(error));
                            }
                        })();
                    },
                },
            ] as const,
        [message, onBrowseFiles, onOpenFile, projectId, t, workspacePath],
    );

    return (
        <div className="flex h-full min-h-0 w-full items-stretch justify-center overflow-auto px-6 py-8">
            <div className="grid w-full max-w-5xl gap-8 lg:grid-cols-[minmax(0,1fr)_280px]">
                <div className="min-w-0">
                    <div className="text-xs font-medium uppercase tracking-[0.04em] opacity-45">
                        {t("canvas.editor.tools.eyebrow", { title })}
                    </div>
                    <h2 className="mt-2 text-3xl font-semibold tracking-tight">{t("canvas.editor.tools.title")}</h2>
                    <p className="mt-2 max-w-xl text-sm leading-6 opacity-60">{t("canvas.editor.tools.subtitle")}</p>

                    <div className="mt-8 grid gap-3 sm:grid-cols-2">
                        {tools.map((tool) => {
                            const Icon = tool.icon;
                            return (
                                <button
                                    key={tool.id}
                                    type="button"
                                    disabled={tool.id === "terminal" && openingTerminal}
                                    className="group rounded-2xl border border-black/10 bg-black/[0.02] px-4 py-4 text-left transition hover:border-black/20 hover:bg-black/[0.04] disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.03] dark:hover:border-white/20 dark:hover:bg-white/[0.06]"
                                    onClick={tool.onClick}
                                >
                                    <div className="flex items-start gap-3">
                                        <span className="mt-0.5 grid size-9 place-items-center rounded-xl border border-black/10 bg-white/70 dark:border-white/10 dark:bg-white/5">
                                            <Icon className="size-4 opacity-80" />
                                        </span>
                                        <span className="min-w-0">
                                            <span className="block text-sm font-medium">{tool.title}</span>
                                            <span className="mt-1 block text-xs leading-5 opacity-55">{tool.description}</span>
                                        </span>
                                    </div>
                                </button>
                            );
                        })}
                    </div>
                </div>

                <aside className="h-fit rounded-2xl border border-black/10 bg-black/[0.02] p-4 dark:border-white/10 dark:bg-white/[0.03]">
                    <div className="flex items-center gap-2 text-sm font-medium">
                        <Briefcase className="size-4 opacity-70" />
                        {t("canvas.editor.tools.workdirTitle")}
                    </div>
                    <div
                        className="mt-3 truncate rounded-xl border border-black/10 bg-black/[0.04] px-3 py-2 font-mono text-[11px] opacity-80 dark:border-white/10 dark:bg-white/[0.06]"
                        title={workspacePath || title}
                    >
                        {workspacePath ? shortenPath(workspacePath) : title}
                    </div>
                    <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
                        <div>
                            <div className="opacity-45">{t("canvas.editor.tools.dirMode")}</div>
                            <div className="mt-1 font-medium">{t("canvas.editor.tools.projectDir")}</div>
                        </div>
                        <div>
                            <div className="opacity-45">{t("canvas.editor.tools.repo")}</div>
                            <div className="mt-1 font-medium">
                                {hasGit ? t("canvas.editor.tools.repoCount", { count: 1 }) : t("canvas.editor.tools.repoNone")}
                            </div>
                        </div>
                    </div>
                    {onOpenFolder ? (
                        <button
                            type="button"
                            className="mt-4 w-full rounded-xl border border-black/10 px-3 py-2 text-xs font-medium transition hover:bg-black/[0.04] dark:border-white/10 dark:hover:bg-white/[0.06]"
                            onClick={onOpenFolder}
                        >
                            {t("canvas.openFolder")}
                        </button>
                    ) : null}
                </aside>
            </div>
        </div>
    );
}
