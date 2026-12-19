import { useEffect, useMemo, useRef, useState } from "react";
import { App, Button, Drawer, Input, Spin, Tooltip, Upload } from "antd";
import { ChevronRight, CircleHelp, Eye, EyeOff, FileArchive, FileText, Folder, FolderOpen, FolderTree, RefreshCw, Trash2 } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { isShippedBuiltinSkill, isZipMagic, normalizeSkillName, packageEntryCount, SKILL_ZIP_LIMITS, type BuiltinSkill, type BuiltinSkillPackageEntry } from "@canvas/lib/agent/builtin-skills";
import {
    groupSkillsByCategory,
    skillCategory,
    SKILL_CATEGORY_ORDER,
    type SkillCategoryId,
} from "@canvas/lib/agent/skill-categories";
import { NOVEL_SKILL_ORDER, skillCardBlurb, skillSearchText } from "@canvas/lib/agent/skill-display";
import { useBuiltinSkillStore } from "@canvas/stores/use-builtin-skill-store";
import { useAgentStore } from "@canvas/stores/use-agent-store";
import { cn } from "@canvas/lib/utils";
import { EmptyState } from "@canvas/components/ui/empty-state";

const PACKAGE_STRUCTURE = `skill-name.zip
└── skill-name/
    ├── SKILL.md
    ├── references/
    ├── scripts/
    └── assets/`;

export default function SkillsPage() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const { message, modal } = App.useApp();
    const fileRef = useRef<HTMLInputElement>(null);
    const [query, setQuery] = useState("");
    const [category, setCategory] = useState<SkillCategoryId | "all">("all");
    const [uploading, setUploading] = useState(false);
    const [detailName, setDetailName] = useState<string | null>(null);
    const [previewPath, setPreviewPath] = useState("SKILL.md");
    const skills = useBuiltinSkillStore((state) => state.skills);
    const hiddenNames = useBuiltinSkillStore((state) => state.hiddenNames);
    const showHidden = useBuiltinSkillStore((state) => state.showHidden);
    const loading = useBuiltinSkillStore((state) => state.loading);
    const loaded = useBuiltinSkillStore((state) => state.loaded);
    const selectedName = useBuiltinSkillStore((state) => state.selectedName);
    const load = useBuiltinSkillStore((state) => state.load);
    const select = useBuiltinSkillStore((state) => state.select);
    const installZip = useBuiltinSkillStore((state) => state.installZip);
    const uninstall = useBuiltinSkillStore((state) => state.uninstall);
    const hide = useBuiltinSkillStore((state) => state.hide);
    const unhide = useBuiltinSkillStore((state) => state.unhide);
    const setShowHidden = useBuiltinSkillStore((state) => state.setShowHidden);
    const openPanel = useAgentStore((state) => state.openPanel);

    useEffect(() => {
        void load();
    }, [load]);

    const hiddenSet = useMemo(() => new Set(hiddenNames), [hiddenNames]);

    const visible = useMemo(() => {
        if (showHidden) return skills;
        return skills.filter((skill) => !hiddenSet.has(skill.name));
    }, [hiddenSet, showHidden, skills]);

    const filtered = useMemo(() => {
        const keyword = query.trim().toLowerCase();
        return visible.filter((skill) => {
            if (category !== "all" && skillCategory(skill) !== category) return false;
            if (!keyword) return true;
            const title = t(`skillsLibrary.titles.${skill.name}`, { defaultValue: "" });
            const summary = t(`skillsLibrary.summaries.${skill.name}`, { defaultValue: "" });
            return skillSearchText(skill, [title, summary].filter(Boolean).join(" ")).includes(keyword);
        });
    }, [category, query, visible]);

    const grouped = useMemo(() => groupSkillsByCategory(filtered), [filtered]);
    const detail = useMemo(() => (detailName ? skills.find((skill) => skill.name === detailName) || null : null), [detailName, skills]);

    useEffect(() => {
        setPreviewPath("SKILL.md");
    }, [detailName]);

    const categoryCounts = useMemo(() => {
        const counts = Object.fromEntries(SKILL_CATEGORY_ORDER.map((id) => [id, 0])) as Record<SkillCategoryId, number>;
        for (const skill of visible) counts[skillCategory(skill)] += 1;
        return counts;
    }, [visible]);

    const uploadZip = async (file: File) => {
        if (!/\.zip$/i.test(file.name) && file.type !== "application/zip" && file.type !== "application/x-zip-compressed") {
            message.error(t("skillsLibrary.zipOnly"));
            return false;
        }
        if (file.size > SKILL_ZIP_LIMITS.maxZipBytes) {
            message.error(t("skillsLibrary.zipTooLarge", { mb: Math.floor(SKILL_ZIP_LIMITS.maxZipBytes / (1024 * 1024)) }));
            return false;
        }
        setUploading(true);
        try {
            const bytes = new Uint8Array(await file.arrayBuffer());
            if (!isZipMagic(bytes)) {
                message.error(t("skillsLibrary.invalidZipMagic"));
                return false;
            }
            const fallback = normalizeSkillName(file.name.replace(/\.zip$/i, "")) || "imported-skill";
            const skill = await installZip(bytes, fallback);
            message.success(t("skillsLibrary.installed", { name: skill.name }));
            if (skill.warnings?.length) {
                message.warning(skill.warnings.slice(0, 3).join("；"), 6);
            }
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("skillsLibrary.installFailed"));
        } finally {
            setUploading(false);
        }
        return false;
    };

    const removeSkill = (name: string) => {
        modal.confirm({
            title: t("skillsLibrary.deleteTitle", { name }),
            content: t("skillsLibrary.deleteDescription"),
            okText: t("skillsLibrary.delete"),
            okButtonProps: { danger: true },
            onOk: async () => {
                try {
                    await uninstall(name);
                    message.success(t("skillsLibrary.deleted", { name }));
                } catch (error) {
                    message.error(error instanceof Error ? error.message : t("skillsLibrary.deleteFailed"));
                }
            },
        });
    };

    const hideSkill = (name: string) => {
        modal.confirm({
            title: t("skillsLibrary.hideTitle", { name }),
            content: t("skillsLibrary.hideDescription"),
            okText: t("skillsLibrary.hide"),
            okButtonProps: { danger: true },
            onOk: () => {
                try {
                    hide(name);
                    message.success(t("skillsLibrary.hidden", { name }));
                } catch {
                    message.error(t("skillsLibrary.hideFailed"));
                }
            },
        });
    };

    const useInAgent = (name: string) => {
        select(name);
        const current = useAgentStore.getState().prompt;
        const cleaned = current
            .replace(/\$[a-z0-9]+(?:-[a-z0-9]+)*/gi, "")
            .replace(/[ \t]{2,}/g, " ")
            .trim();
        useAgentStore.getState().setAgentState({ prompt: cleaned, activeTab: "chat" });
        openPanel();
        navigate("/canvas");
        message.success(t("skillsLibrary.readyInChat", { name }));
    };

    return (
        <div className="flex h-full flex-col overflow-hidden bg-background text-stone-800 dark:text-stone-100">
            <main className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6 lg:px-8">
                <div className="mx-auto w-full max-w-[1400px]">
                    <div className="flex items-center gap-2">
                        <h1 className="text-2xl font-semibold tracking-tight">{t("skillsLibrary.title")}</h1>
                        <Tooltip
                            placement="bottomLeft"
                            styles={{ root: { maxWidth: 320 } }}
                            title={
                                <div className="space-y-1.5 py-0.5">
                                    <div className="text-xs font-medium">{t("skillsLibrary.packageHintTitle")}</div>
                                    <pre className="m-0 whitespace-pre font-mono text-[11px] leading-5 opacity-90">{PACKAGE_STRUCTURE}</pre>
                                </div>
                            }
                        >
                            <button
                                type="button"
                                className="inline-flex size-7 items-center justify-center rounded-full text-stone-400 transition hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-stone-800 dark:hover:text-stone-200"
                                aria-label={t("skillsLibrary.packageHintTitle")}
                            >
                                <CircleHelp className="size-4" />
                            </button>
                        </Tooltip>
                        <span className="ml-1 text-sm text-stone-500 dark:text-stone-400">{t("skillsLibrary.count", { count: visible.length })}</span>
                    </div>
                    <p className="mt-1 text-sm text-stone-500 dark:text-stone-400">{t("skillsLibrary.subtitleShort")}</p>

                    <div className="mt-4">
                        <Upload.Dragger
                            multiple={false}
                            showUploadList={false}
                            accept=".zip,application/zip,application/x-zip-compressed"
                            disabled={uploading}
                            beforeUpload={(file) => {
                                void uploadZip(file);
                                return false;
                            }}
                            className="!rounded-xl [&_.ant-upload-drag]:!border-stone-300/80 [&_.ant-upload-drag]:!bg-transparent [&_.ant-upload-drag]:!px-3 [&_.ant-upload-drag]:!py-2 dark:[&_.ant-upload-drag]:!border-stone-700"
                        >
                            <div className="flex items-center justify-between gap-3 px-1 py-0.5">
                                <div className="flex min-w-0 items-center gap-2 text-left">
                                    <FileArchive className="size-4 shrink-0 text-stone-500" />
                                    <div className="min-w-0 truncate text-sm text-stone-700 dark:text-stone-200">
                                        {uploading ? t("skillsLibrary.uploading") : t("skillsLibrary.dropZipCompact")}
                                    </div>
                                </div>
                                <Button
                                    size="small"
                                    type="primary"
                                    loading={uploading}
                                    icon={<FileArchive className="size-3.5" />}
                                    onClick={(event) => {
                                        event.stopPropagation();
                                        fileRef.current?.click();
                                    }}
                                >
                                    {t("skillsLibrary.uploadZip")}
                                </Button>
                            </div>
                        </Upload.Dragger>
                    </div>

                    <input
                        ref={fileRef}
                        hidden
                        type="file"
                        accept=".zip,application/zip,application/x-zip-compressed"
                        onChange={(event) => {
                            const file = event.target.files?.[0];
                            event.target.value = "";
                            if (file) void uploadZip(file);
                        }}
                    />

                    <div className="mt-5 flex flex-col gap-3">
                        <div className="flex flex-wrap gap-1.5">
                            <CategoryChip
                                active={category === "all"}
                                label={t("skillsLibrary.categoryAll")}
                                count={visible.length}
                                onClick={() => setCategory("all")}
                            />
                            {SKILL_CATEGORY_ORDER.filter((id) => categoryCounts[id] > 0).map((id) => (
                                <CategoryChip
                                    key={id}
                                    active={category === id}
                                    label={t(`skillsLibrary.categories.${id}`)}
                                    count={categoryCounts[id]}
                                    onClick={() => setCategory(id)}
                                />
                            ))}
                        </div>
                        <div className="flex items-center gap-2">
                            <Input.Search
                                allowClear
                                value={query}
                                onChange={(event) => setQuery(event.target.value)}
                                placeholder={t("skillsLibrary.search")}
                                className="min-w-0 flex-1"
                            />
                            <Tooltip title={t("skillsLibrary.showHidden")}>
                                <Button
                                    className="!h-8 !min-w-8 !px-2"
                                    type={showHidden ? "primary" : "default"}
                                    icon={showHidden ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
                                    aria-label={t("skillsLibrary.showHidden")}
                                    onClick={() => setShowHidden(!showHidden)}
                                >
                                    {hiddenNames.length ? hiddenNames.length : null}
                                </Button>
                            </Tooltip>
                            <Tooltip title={t("skillsLibrary.reload")}>
                                <Button
                                    className="!h-8 !w-8 !min-w-8 !px-0"
                                    icon={<RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />}
                                    aria-label={t("skillsLibrary.reload")}
                                    onClick={() => void load(true)}
                                />
                            </Tooltip>
                        </div>
                    </div>

                    <div className="mt-5 space-y-8">
                        {loading && !loaded ? (
                            <div className="flex justify-center py-24">
                                <Spin />
                            </div>
                        ) : grouped.length ? (
                            grouped.map((group) => (
                                <section key={group.id} aria-labelledby={`skill-cat-${group.id}`}>
                                    <header className="mb-3">
                                        <div className="flex items-baseline gap-2">
                                            <h2 id={`skill-cat-${group.id}`} className="text-sm font-semibold tracking-tight text-stone-700 dark:text-stone-200">
                                                {t(`skillsLibrary.categories.${group.id}`)}
                                            </h2>
                                            <span className="text-xs text-stone-400">{group.skills.length}</span>
                                        </div>
                                        {group.id === "novel" ? (
                                            <p className="mt-1 text-xs leading-5 text-stone-500 dark:text-stone-400">{t("skillsLibrary.pipelineHint")}</p>
                                        ) : null}
                                    </header>
                                    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                                        {group.skills.map((skill) => {
                                            const active = skill.name === selectedName;
                                            const entryCount = packageEntryCount(skill);
                                            const shipped = isShippedBuiltinSkill(skill);
                                            const isHidden = hiddenSet.has(skill.name);
                                            const title = t(`skillsLibrary.titles.${skill.name}`, { defaultValue: skill.name });
                                            const step = group.id === "novel" ? NOVEL_SKILL_ORDER.indexOf(skill.name as (typeof NOVEL_SKILL_ORDER)[number]) + 1 : 0;
                                            return (
                                                <div
                                                    key={skill.path || skill.name}
                                                    className="flex h-full cursor-pointer flex-col rounded-2xl border border-stone-200/80 bg-white/80 p-4 transition hover:border-stone-300 hover:shadow-sm dark:border-stone-700/80 dark:bg-stone-900/50 dark:hover:border-stone-600"
                                                    onClick={() => setDetailName(skill.name)}
                                                >
                                                    {skill.previewUrl ? (
                                                        <img src={skill.previewUrl} alt="" className="mb-3 h-28 w-full rounded-xl object-cover object-top" />
                                                    ) : null}
                                                    <div className="flex items-start gap-2">
                                                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                                                            <span className="truncate text-base font-semibold">{title}</span>
                                                            {step ? (
                                                                <span className="rounded-full bg-stone-500/10 px-2 py-0.5 text-[11px] text-stone-500">
                                                                    {t("skillsLibrary.pipelineStep", { n: step })}
                                                                </span>
                                                            ) : null}
                                                            <span className="truncate text-xs text-stone-400">@{skill.name}</span>
                                                            {active ? (
                                                                <span className="rounded-full bg-sky-500/10 px-2 py-0.5 text-[11px] text-sky-600 dark:text-sky-300">
                                                                    {t("skillsLibrary.active")}
                                                                </span>
                                                            ) : null}
                                                            {shipped ? (
                                                                <span className="rounded-full bg-stone-500/10 px-2 py-0.5 text-[11px] text-stone-400">
                                                                    {t("skillsLibrary.shipped")}
                                                                </span>
                                                            ) : null}
                                                            {isHidden ? (
                                                                <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-700 dark:text-amber-300">
                                                                    {t("skillsLibrary.hiddenBadge")}
                                                                </span>
                                                            ) : null}
                                                            <span className="rounded-full bg-stone-500/10 px-2 py-0.5 text-[11px] text-stone-500">
                                                                {t("skillsLibrary.packageEntryCount", { count: entryCount })}
                                                            </span>
                                                        </div>
                                                        <button
                                                            type="button"
                                                            className="shrink-0 rounded-md px-1.5 py-0.5 text-xs text-stone-500 transition hover:bg-stone-100 hover:text-stone-800 dark:hover:bg-stone-800 dark:hover:text-stone-100"
                                                            onClick={(event) => {
                                                                event.stopPropagation();
                                                                setDetailName(skill.name);
                                                            }}
                                                        >
                                                            {t("skillsLibrary.openDetail")}
                                                        </button>
                                                    </div>
                                                    <p className="mt-1 line-clamp-2 flex-1 text-sm leading-6 text-stone-500 dark:text-stone-400">
                                                        {skillCardBlurb(
                                                            skill.description,
                                                            t(`skillsLibrary.summaries.${skill.name}`, { defaultValue: "" }),
                                                            t("skillsLibrary.noDescription"),
                                                        )}
                                                    </p>
                                                    <div className="mt-4 flex flex-wrap items-center gap-2" onClick={(event) => event.stopPropagation()}>
                                                        <Button
                                                            type={active ? "default" : "primary"}
                                                            className="flex-1"
                                                            disabled={isHidden}
                                                            onClick={() => useInAgent(skill.name)}
                                                        >
                                                            {t("skillsLibrary.useInChat")}
                                                        </Button>
                                                        {shipped ? (
                                                            isHidden ? (
                                                                <Button type="default" onClick={() => {
                                                                    unhide(skill.name);
                                                                    message.success(t("skillsLibrary.restored", { name: skill.name }));
                                                                }}>
                                                                    {t("skillsLibrary.restore")}
                                                                </Button>
                                                            ) : (
                                                                <Button danger type="default" icon={<Trash2 className="size-3.5" />} onClick={() => hideSkill(skill.name)}>
                                                                    {t("skillsLibrary.hide")}
                                                                </Button>
                                                            )
                                                        ) : (
                                                            <Button danger type="default" icon={<Trash2 className="size-3.5" />} onClick={() => removeSkill(skill.name)}>
                                                                {t("skillsLibrary.delete")}
                                                            </Button>
                                                        )}
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </section>
                            ))
                        ) : (
                            <EmptyState className="py-16" description={t("skillsLibrary.emptyZip")} />
                        )}
                    </div>
                </div>
            </main>
            <SkillDetailDrawer
                skill={detail}
                selected={Boolean(detail && detail.name === selectedName)}
                previewPath={previewPath}
                onPreviewPath={setPreviewPath}
                onClose={() => setDetailName(null)}
                onUse={(name) => {
                    useInAgent(name);
                    setDetailName(null);
                }}
            />
        </div>
    );
}

function skillPackageEntries(skill: BuiltinSkill): BuiltinSkillPackageEntry[] {
    if (skill.packageEntries?.length) return skill.packageEntries;
    return [
        { path: "SKILL.md", bytes: skill.instructions.length, role: "skill", encoding: "text" },
        ...Object.keys(skill.files || {}).map(
            (path): BuiltinSkillPackageEntry => ({
                path,
                bytes: (skill.files?.[path] || "").length,
                role: "other",
                encoding: "text",
            }),
        ),
    ];
}

function SkillDetailDrawer({
    skill,
    selected,
    previewPath,
    onPreviewPath,
    onClose,
    onUse,
}: {
    skill: BuiltinSkill | null;
    selected: boolean;
    previewPath: string;
    onPreviewPath: (path: string) => void;
    onClose: () => void;
    onUse: (name: string) => void;
}) {
    const { t } = useTranslation();
    const entries = skill ? skillPackageEntries(skill) : [];
    const previewBody = !skill ? "" : previewPath === "SKILL.md" ? skill.instructions : skill.files?.[previewPath] || "";
    const previewIsText =
        previewPath === "SKILL.md" ||
        entries.find((item) => item.path === previewPath)?.encoding === "text" ||
        /\.(md|txt|json|ya?ml|toml|csv|tsv|js|ts|mjs|cjs|py|sh|html|css|svg)$/i.test(previewPath);

    return (
        <Drawer title={skill ? t(`skillsLibrary.titles.${skill.name}`, { defaultValue: skill.name }) : t("skillsLibrary.details")} open={Boolean(skill)} size="large" onClose={onClose}>
            {skill ? (
                <div className="space-y-4">
                    <div>
                        <div className="text-xs text-stone-400">@{skill.name}</div>
                        <p className="mt-2 text-sm leading-6 text-stone-600 dark:text-stone-300">
                            {skillCardBlurb(
                                skill.description,
                                t(`skillsLibrary.summaries.${skill.name}`, { defaultValue: "" }),
                                t("skillsLibrary.noDescription"),
                            )}
                        </p>
                    </div>
                    {skill.previewUrl ? <img src={skill.previewUrl} alt="" className="h-36 w-full rounded-xl object-cover object-top" /> : null}
                    <div className="flex flex-wrap gap-2">
                        <Button type="primary" onClick={() => onUse(skill.name)}>
                            {selected ? t("skillsLibrary.active") : t("skillsLibrary.useInChat")}
                        </Button>
                    </div>
                    <div className="rounded-xl border border-stone-200 px-3 py-3 dark:border-stone-700">
                        <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-stone-400">
                            <FolderTree className="size-3.5" />
                            {t("skillsLibrary.packageStructure")}
                        </div>
                        <SkillPackageTree skillName={skill.name} entries={entries} selectedPath={previewPath} onSelect={onPreviewPath} />
                    </div>
                    <div className="rounded-xl border border-stone-200 px-3 py-3 dark:border-stone-700">
                        <div className="mb-2 text-[11px] font-medium uppercase tracking-wide text-stone-400">
                            {previewPath === "SKILL.md" ? t("skillsLibrary.instructions") : previewPath}
                        </div>
                        {previewIsText && previewBody ? (
                            <pre className="m-0 max-h-[46vh] overflow-auto whitespace-pre-wrap break-words font-sans text-xs leading-5 text-stone-700 dark:text-stone-200">
                                {previewBody}
                            </pre>
                        ) : (
                            <div className="text-xs leading-5 text-stone-500">{t("skillsLibrary.binaryFilePreview")}</div>
                        )}
                    </div>
                </div>
            ) : null}
        </Drawer>
    );
}

type PackageTreeNode = {
    name: string;
    path: string;
    file: boolean;
    children: PackageTreeNode[];
};

function buildPackageTree(skillName: string, entries: BuiltinSkillPackageEntry[]): PackageTreeNode {
    const root: PackageTreeNode = { name: skillName || "skill", path: "", file: false, children: [] };
    const paths = entries.map((entry) => entry.path);
    if (!paths.some((path) => /^SKILL\.md$/i.test(path))) paths.unshift("SKILL.md");
    for (const filePath of [...new Set(paths)].sort((a, b) => a.localeCompare(b, "zh-CN"))) {
        const parts = filePath.split("/").filter(Boolean);
        let current = root;
        parts.forEach((part, index) => {
            const isFile = index === parts.length - 1;
            const path = parts.slice(0, index + 1).join("/");
            let child = current.children.find((item) => item.name === part && item.file === isFile);
            if (!child) {
                child = { name: part, path, file: isFile, children: [] };
                current.children.push(child);
            }
            current = child;
        });
    }
    const sortNodes = (nodes: PackageTreeNode[]) => {
        nodes.sort((a, b) => Number(a.file) - Number(b.file) || a.name.localeCompare(b.name, "zh-CN"));
        nodes.forEach((node) => sortNodes(node.children));
    };
    sortNodes(root.children);
    return root;
}

function SkillPackageTree({
    skillName,
    entries,
    selectedPath,
    onSelect,
}: {
    skillName: string;
    entries: BuiltinSkillPackageEntry[];
    selectedPath: string;
    onSelect: (path: string) => void;
}) {
    const tree = useMemo(() => buildPackageTree(skillName, entries), [entries, skillName]);
    const [openFolders, setOpenFolders] = useState<Record<string, boolean>>({});

    useEffect(() => {
        const next: Record<string, boolean> = { "": true };
        const walk = (node: PackageTreeNode) => {
            if (!node.file) next[node.path] = true;
            node.children.forEach(walk);
        };
        walk(tree);
        setOpenFolders(next);
    }, [tree]);

    return (
        <div className="max-h-56 overflow-auto rounded-lg bg-stone-50/80 py-1 dark:bg-stone-950/40">
            <PackageTreeRow node={tree} depth={0} selectedPath={selectedPath} openFolders={openFolders} onToggle={(path) => setOpenFolders((prev) => ({ ...prev, [path]: !prev[path] }))} onSelect={onSelect} />
        </div>
    );
}

function PackageTreeRow({
    node,
    depth,
    selectedPath,
    openFolders,
    onToggle,
    onSelect,
}: {
    node: PackageTreeNode;
    depth: number;
    selectedPath: string;
    openFolders: Record<string, boolean>;
    onToggle: (path: string) => void;
    onSelect: (path: string) => void;
}) {
    const open = openFolders[node.path] !== false;
    if (node.file) {
        const selected = selectedPath === node.path;
        return (
            <button
                type="button"
                className={cn(
                    "flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left text-xs transition",
                    selected ? "bg-stone-200/80 text-stone-950 dark:bg-stone-800 dark:text-stone-50" : "text-stone-600 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-900",
                )}
                style={{ paddingLeft: 8 + depth * 14 }}
                onClick={() => onSelect(node.path)}
                title={node.path}
            >
                <FileText className="size-3.5 shrink-0 opacity-60" />
                <span className="truncate">{node.name}</span>
            </button>
        );
    }

    return (
        <div>
            <button
                type="button"
                className="flex w-full items-center gap-1 rounded-md py-1 pr-2 text-left text-xs text-stone-700 transition hover:bg-stone-100 dark:text-stone-200 dark:hover:bg-stone-900"
                style={{ paddingLeft: 8 + depth * 14 }}
                onClick={() => onToggle(node.path)}
            >
                <ChevronRight className={cn("size-3.5 shrink-0 text-stone-400 transition", open && "rotate-90")} />
                {open ? <FolderOpen className="size-3.5 shrink-0 text-amber-600/80" /> : <Folder className="size-3.5 shrink-0 text-amber-600/80" />}
                <span className="truncate font-medium">{node.name}/</span>
            </button>
            {open
                ? node.children.map((child) => (
                      <PackageTreeRow
                          key={`${child.file ? "f" : "d"}:${child.path}`}
                          node={child}
                          depth={depth + 1}
                          selectedPath={selectedPath}
                          openFolders={openFolders}
                          onToggle={onToggle}
                          onSelect={onSelect}
                      />
                  ))
                : null}
        </div>
    );
}

function CategoryChip(props: { active: boolean; label: string; count: number; onClick: () => void }) {
    return (
        <button type="button" onClick={props.onClick} className={cn("mc-choice-chip !px-3 !py-1 !text-xs font-medium", props.active && "is-active")}>
            {props.label}
            <span className="ml-1 opacity-70">{props.count}</span>
        </button>
    );
}
