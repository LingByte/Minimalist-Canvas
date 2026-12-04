import { useEffect, useMemo, useState } from "react";
import { App } from "antd";
import { Briefcase, FolderTree, GitBranch, Globe, SquareTerminal } from "lucide-react";
import { useTranslation } from "react-i18next";

import { canvasWorkspaceDir, isTauri } from "@canvas/services/fs-store";
import {
    listWorkspaceChildren,
    readWorkspaceTextFile,
    resolveWorkspaceAbsolutePath,
    writeWorkspaceTextFile,
} from "@canvas/lib/project-workspace-fs";
import { listWorkspaceGitChanges } from "@canvas/lib/project-workspace-git";

function shortenPath(path: string, max = 42) {
    const normalized = path.replace(/\\/g, "/");
    if (normalized.length <= max) return normalized;
    return `…${normalized.slice(-(max - 1))}`;
}

async function firstExistingPath(projectId: string, candidates: string[]) {
    for (const path of candidates) {
        try {
            await readWorkspaceTextFile(projectId, path);
            return path;
        } catch {
            // try next
        }
    }
    return null;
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
    const [busyId, setBusyId] = useState<string | null>(null);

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
                    onClick: () => {
                        void (async () => {
                            setBusyId("browse");
                            try {
                                onBrowseFiles?.();
                                const listing = await listWorkspaceChildren(projectId, "").catch(() => ({
                                    files: [] as string[],
                                    directories: [] as string[],
                                }));
                                const preferred =
                                    (await firstExistingPath(projectId, [
                                        "README.md",
                                        "readme.md",
                                        ".minimalist/project.json",
                                        ".minimalist/outline.md",
                                    ])) ||
                                    listing.files.find((name) => /\.(md|txt|json)$/i.test(name)) ||
                                    listing.files[0];
                                if (preferred) {
                                    onOpenFile?.(preferred);
                                    message.success(t("canvas.editor.tools.browseOpened", { file: preferred }));
                                } else {
                                    message.info(t("canvas.editor.tools.browseTreeOnly"));
                                }
                            } finally {
                                setBusyId(null);
                            }
                        })();
                    },
                },
                {
                    id: "diff",
                    icon: GitBranch,
                    title: t("canvas.editor.tools.diffTitle"),
                    description: t("canvas.editor.tools.diffDesc"),
                    onClick: () => {
                        void (async () => {
                            setBusyId("diff");
                            try {
                                const changes = await listWorkspaceGitChanges(projectId);
                                if (!changes.length) {
                                    message.info(t("canvas.editor.tools.diffEmpty"));
                                    onBrowseFiles?.();
                                    return;
                                }
                                const lines = [
                                    `# ${t("canvas.editor.tools.diffTitle")}`,
                                    "",
                                    t("canvas.editor.tools.diffSummary", { count: changes.length }),
                                    "",
                                    "| path | kind | + | - |",
                                    "| --- | --- | ---: | ---: |",
                                    ...changes.map((file) => {
                                        const add = file.additions == null ? "—" : String(file.additions);
                                        const del = file.deletions == null ? "—" : String(file.deletions);
                                        return `| \`${file.path}\` | ${file.kind} | ${add} | ${del} |`;
                                    }),
                                    "",
                                ];
                                const reportPath = ".minimalist/harness/changes.md";
                                await writeWorkspaceTextFile(projectId, reportPath, `${lines.join("\n")}\n`);
                                onOpenFile?.(reportPath);
                                const firstFile = changes.find((file) => file.kind !== "deleted")?.path;
                                if (firstFile && firstFile !== reportPath) {
                                    // Keep report as the landing tab; still hint the first dirty file.
                                    message.success(
                                        t("canvas.editor.tools.diffOpened", {
                                            count: changes.length,
                                            file: firstFile,
                                        }),
                                    );
                                } else {
                                    message.success(t("canvas.editor.tools.diffOpened", { count: changes.length, file: reportPath }));
                                }
                            } catch (error) {
                                message.error(error instanceof Error ? error.message : String(error));
                                onBrowseFiles?.();
                            } finally {
                                setBusyId(null);
                            }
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
                            setBusyId("terminal");
                            try {
                                const { invoke } = await import("@tauri-apps/api/core");
                                const cwd = workspacePath || (await canvasWorkspaceDir(projectId));
                                await invoke("open_project_terminal", { cwd });
                                message.success(t("canvas.editor.tools.terminalOpened"));
                            } catch (error) {
                                const raw = String(error instanceof Error ? error.message : error);
                                message.error(raw || t("canvas.editor.tools.terminalFailed"));
                            } finally {
                                setBusyId(null);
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
                            setBusyId("browser");
                            try {
                                const listing = await listWorkspaceChildren(projectId, "").catch(() => ({
                                    files: [] as string[],
                                    directories: [] as string[],
                                }));
                                const html =
                                    listing.files.find((name) => /^index\.html$/i.test(name)) ||
                                    listing.files.find((name) => /\.html?$/i.test(name));
                                if (html && isTauri()) {
                                    const absolute = await resolveWorkspaceAbsolutePath(projectId, html);
                                    const { openPath } = await import("@tauri-apps/plugin-opener");
                                    await openPath(absolute);
                                    message.success(t("canvas.editor.tools.browserOpenedFile", { file: html }));
                                    return;
                                }
                                const preview =
                                    (await firstExistingPath(projectId, ["README.md", "readme.md"])) ||
                                    listing.files.find((name) => /\.md$/i.test(name));
                                if (preview) {
                                    onOpenFile?.(preview);
                                    message.success(t("canvas.editor.tools.browserOpenedPreview", { file: preview }));
                                    return;
                                }
                                if (isTauri()) {
                                    const { openUrl } = await import("@tauri-apps/plugin-opener");
                                    const url = window.location.origin || "http://127.0.0.1:1420/";
                                    await openUrl(url);
                                    message.success(t("canvas.editor.tools.browserOpenedUrl"));
                                    return;
                                }
                                window.open(window.location.origin || "/", "_blank", "noopener,noreferrer");
                            } catch (error) {
                                message.error(error instanceof Error ? error.message : String(error));
                            } finally {
                                setBusyId(null);
                            }
                        })();
                    },
                },
            ] as const,
        [message, onBrowseFiles, onOpenFile, projectId, t, workspacePath],
    );

    return (
        // Breakpoints must follow the preview pane width, not the app window —
        // viewport sm/lg was forcing a two-column tool grid inside a narrow split.
        <div className="@container relative z-[1] flex h-full min-h-0 w-full items-stretch justify-center overflow-auto px-4 py-6 pointer-events-auto @min-[480px]:px-6 @min-[480px]:py-8">
            <div className="grid w-full max-w-5xl grid-cols-1 gap-6 @min-[720px]:grid-cols-[minmax(0,1fr)_minmax(220px,280px)] @min-[720px]:gap-8">
                <div className="min-w-0">
                    <div className="text-xs font-medium uppercase tracking-[0.04em] opacity-45">
                        {t("canvas.editor.tools.eyebrow", { title })}
                    </div>
                    <h2 className="mt-2 text-2xl font-semibold tracking-tight @min-[480px]:text-3xl">
                        {t("canvas.editor.tools.title")}
                    </h2>
                    <p className="mt-2 max-w-xl text-sm leading-6 opacity-60">{t("canvas.editor.tools.subtitle")}</p>

                    <div className="mt-8 grid grid-cols-1 gap-3 @min-[420px]:grid-cols-2">
                        {tools.map((tool) => {
                            const Icon = tool.icon;
                            const busy = busyId === tool.id;
                            return (
                                <button
                                    key={tool.id}
                                    type="button"
                                    disabled={busy}
                                    aria-busy={busy}
                                    className="group relative z-[1] w-full min-w-0 cursor-pointer rounded-2xl border border-black/10 bg-black/[0.02] px-4 py-4 text-left transition hover:border-black/20 hover:bg-black/[0.04] disabled:cursor-wait disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.03] dark:hover:border-white/20 dark:hover:bg-white/[0.06]"
                                    onClick={(event) => {
                                        event.preventDefault();
                                        event.stopPropagation();
                                        tool.onClick();
                                    }}
                                >
                                    <div className="flex min-w-0 items-start gap-3">
                                        <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl border border-black/10 bg-white/70 dark:border-white/10 dark:bg-white/5">
                                            <Icon className="size-4 opacity-80" />
                                        </span>
                                        <span className="min-w-0 flex-1 overflow-hidden">
                                            <span className="block truncate text-sm font-medium">{tool.title}</span>
                                            <span className="mt-1 block text-xs leading-5 break-words opacity-55">
                                                {tool.description}
                                            </span>
                                        </span>
                                    </div>
                                </button>
                            );
                        })}
                    </div>
                </div>

                <aside className="h-fit min-w-0 rounded-2xl border border-black/10 bg-black/[0.02] p-4 dark:border-white/10 dark:bg-white/[0.03]">
                    <div className="flex items-center gap-2 text-sm font-medium">
                        <Briefcase className="size-4 shrink-0 opacity-70" />
                        {t("canvas.editor.tools.workdirTitle")}
                    </div>
                    <div
                        className="mt-3 truncate rounded-xl border border-black/10 bg-black/[0.04] px-3 py-2 font-mono text-[11px] opacity-80 dark:border-white/10 dark:bg-white/[0.06]"
                        title={workspacePath || title}
                    >
                        {workspacePath ? shortenPath(workspacePath) : title}
                    </div>
                    <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
                        <div className="min-w-0">
                            <div className="opacity-45">{t("canvas.editor.tools.dirMode")}</div>
                            <div className="mt-1 font-medium">{t("canvas.editor.tools.projectDir")}</div>
                        </div>
                        <div className="min-w-0">
                            <div className="opacity-45">{t("canvas.editor.tools.repo")}</div>
                            <div className="mt-1 font-medium">
                                {hasGit ? t("canvas.editor.tools.repoCount", { count: 1 }) : t("canvas.editor.tools.repoNone")}
                            </div>
                        </div>
                    </div>
                    {onOpenFolder ? (
                        <button
                            type="button"
                            className="mt-4 w-full cursor-pointer rounded-xl border border-black/10 px-3 py-2 text-xs font-medium transition hover:bg-black/[0.04] dark:border-white/10 dark:hover:bg-white/[0.06]"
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
