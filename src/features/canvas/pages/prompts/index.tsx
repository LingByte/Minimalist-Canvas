import { FolderPlus, RefreshCw, Search } from "lucide-react";
import { type ReactNode, type UIEvent, useEffect, useState } from "react";
import { App, Button, Input, Spin, Tag } from "antd";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { EmptyState } from "@canvas/components/ui/empty-state";
import { PromptCard } from "@canvas/components/prompts/prompt-card";
import { PromptTagFilter } from "@canvas/components/prompts/prompt-tag-filter";
import { usePromptList } from "@canvas/components/prompts/use-prompt-list";
import { PromptDetailDialog } from "./components/prompt-detail-dialog";
import { useCopyText } from "@canvas/hooks/use-copy-text";
import { cn } from "@canvas/lib/utils";
import { useAssetStore } from "@canvas/stores/use-asset-store";
import { ALL_PROMPTS_OPTION, fetchPromptLibraryMeta, formatPromptSyncedAt, refreshAllSources, type Prompt } from "@canvas/services/api/prompts";

const PROMPT_LIBRARY_META_KEY = ["prompt-library-meta"];

export default function PromptsPage() {
    const { message } = App.useApp();
    const { i18n, t } = useTranslation();
    const queryClient = useQueryClient();
    const [titleKeyword, setTitleKeyword] = useState("");
    const [selectedTags, setSelectedTags] = useState<string[]>([]);
    const [selectedCategory, setSelectedCategory] = useState(ALL_PROMPTS_OPTION);
    const [selectedPrompt, setSelectedPrompt] = useState<Prompt | null>(null);
    const [syncing, setSyncing] = useState(false);
    const addAsset = useAssetStore((state) => state.addAsset);
    const copyText = useCopyText();
    const { query, items: promptItems, tags: promptTags, categories: promptCategoryOptions, total: totalPrompts } = usePromptList({ keyword: titleKeyword, tags: selectedTags, category: selectedCategory });
    const metaQuery = useQuery({
        queryKey: PROMPT_LIBRARY_META_KEY,
        queryFn: fetchPromptLibraryMeta,
        staleTime: 5 * 60_000,
        refetchOnMount: false,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    });
    const libraryEmpty = metaQuery.isSuccess && (metaQuery.data?.cachedCount ?? 0) === 0;
    const lastSyncedAt = metaQuery.data?.lastSyncedAt || "";

    const handleSync = async () => {
        setSyncing(true);
        try {
            const summary = await refreshAllSources();
            const [result] = await Promise.all([
                query.refetch(),
                metaQuery.refetch(),
                queryClient.invalidateQueries({ queryKey: ["side-panel-prompts"] }),
            ]);
            if (result.isError) throw result.error;
            message.success(
                t("prompts.syncSuccess", {
                    total: result.data?.pages[0]?.total ?? summary.total ?? totalPrompts,
                }),
            );
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("prompts.syncFailed"));
        } finally {
            setSyncing(false);
        }
    };

    useEffect(() => {
        if (query.isError) message.error(query.error instanceof Error ? query.error.message : t("prompts.loadFailed"));
    }, [message, query.error, query.isError, t]);

    const toggleTag = (tag: string) => {
        if (tag === ALL_PROMPTS_OPTION) return setSelectedTags([]);
        setSelectedTags((items) => (items.includes(tag) ? items.filter((item) => item !== tag) : [...items, tag]));
    };

    const savePromptAsset = (item: Prompt) => {
        addAsset({ kind: "text", title: item.title, coverUrl: item.coverUrl, tags: item.tags, source: item.category, data: { content: item.prompt }, metadata: { source: "prompt-library", promptId: item.id, githubUrl: item.githubUrl } });
        message.success(t("common.addedToAssets"));
    };

    const handleListScroll = (event: UIEvent<HTMLDivElement>) => {
        const target = event.currentTarget;
        if (query.hasNextPage && !query.isFetchingNextPage && target.scrollTop + target.clientHeight >= target.scrollHeight - 160) void query.fetchNextPage();
    };

    return (
        <div className="flex h-full flex-col overflow-hidden bg-background text-stone-800 dark:text-stone-100">
            <main className="min-h-0 flex-1 overflow-y-auto bg-background bg-[radial-gradient(#e5e7eb_1px,transparent_1px)] px-4 py-6 [background-size:16px_16px] sm:px-6 lg:py-8 dark:bg-[radial-gradient(rgba(245,245,244,.16)_1px,transparent_1px)]" onScroll={handleListScroll}>
                <div className="mx-auto max-w-7xl">
                    <div className="flex items-center justify-center gap-3">
                        <div className="text-center">
                            <h1 className="text-2xl font-semibold text-stone-950 dark:text-stone-100">{t("prompts.title")}</h1>
                            <p className="mt-1 text-sm text-stone-500 dark:text-stone-400">{t("prompts.total", { count: totalPrompts })}</p>
                            {lastSyncedAt ? <p className="mt-1 text-xs text-stone-400 dark:text-stone-500">{t("prompts.lastSynced", { time: formatPromptSyncedAt(lastSyncedAt, i18n.resolvedLanguage) })}</p> : null}
                        </div>
                        <Button
                            size="small"
                            icon={<RefreshCw className={cn("size-3.5", syncing && "animate-spin")} />}
                            loading={syncing}
                            onClick={handleSync}
                            className="!mt-1"
                        >
                            {t("prompts.sync")}
                        </Button>
                    </div>
                    <div className="mt-5 grid items-start gap-5 lg:grid-cols-[240px_minmax(0,1fr)] lg:gap-6">
                        <aside className="thin-scrollbar max-h-72 overflow-y-auto border-b border-stone-200 pb-5 lg:sticky lg:top-0 lg:max-h-[calc(100dvh-6rem)] lg:border-b-0 lg:border-r lg:pb-8 lg:pr-5 dark:border-stone-800">
                            <PromptFilter label={t("prompts.category")} options={promptCategoryOptions} selected={selectedCategory} onChange={setSelectedCategory} />
                            <div className="mt-6">
                                <PromptTagFilter tags={promptTags} selected={selectedTags} onToggle={toggleTag} />
                            </div>
                        </aside>
                        <section className="min-w-0">
                            <Input size="large" prefix={<Search className="size-4 text-stone-400" />} value={titleKeyword} placeholder={t("prompts.search")} onChange={(event) => setTitleKeyword(event.target.value)} />
                            {query.isLoading || (query.isFetching && promptItems.length === 0) ? (
                                <div className="flex h-60 flex-col items-center justify-center gap-2">
                                    <Spin />
                                    <p className="text-xs text-stone-500 dark:text-stone-400">{t("prompts.loading")}</p>
                                </div>
                            ) : null}
                            {!query.isLoading && !(query.isFetching && promptItems.length === 0) ? (
                                <div className="mt-5">
                                    <PromptGrid items={promptItems} onOpen={setSelectedPrompt} renderActions={(item) => <Button type="text" size="small" icon={<FolderPlus className="size-3.5" />} onClick={() => savePromptAsset(item)}>{t("common.addToAssets")}</Button>} onCopy={(item) => copyText(item.prompt, t("common.promptCopied"))} emptyText={libraryEmpty ? t("prompts.emptyLocal") : t("prompts.empty")} />
                                </div>
                            ) : null}
                            <div className="mt-6 text-center text-xs text-stone-500 dark:text-stone-400">{query.isFetchingNextPage ? t("prompts.loading") : query.hasNextPage ? t("prompts.loadMore") : promptItems.length > 0 ? t("prompts.end") : null}</div>
                        </section>
                    </div>
                </div>
            </main>

            <PromptDetailDialog prompt={selectedPrompt} onClose={() => setSelectedPrompt(null)} onCopy={(prompt) => copyText(prompt, t("common.promptCopied"))} onSaveAsset={savePromptAsset} />
        </div>
    );
}

function PromptFilter({ label, options, selected, onChange }: { label: string; options: string[]; selected: string; onChange: (value: string) => void }) {
    const { t } = useTranslation();
    return <div><div className="mb-2 text-xs font-semibold uppercase tracking-widest text-stone-400 dark:text-stone-500">{label}</div><div className="flex flex-wrap gap-1.5">{options.map((option) => <Tag.CheckableTag key={option} checked={selected === option} className={cn("prompt-filter-tag", selected === option && "is-active")} onChange={() => onChange(option)}>{option === ALL_PROMPTS_OPTION ? t("common.all") : option}</Tag.CheckableTag>)}</div></div>;
}

function PromptGrid({ items, onOpen, onCopy, renderActions, emptyText }: { items: Prompt[]; onOpen: (item: Prompt) => void; onCopy: (item: Prompt) => void; renderActions: (item: Prompt) => ReactNode; emptyText: string }) {
    return <div><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{items.map((item) => <PromptCard key={`${item.sourceId}:${item.id}`} item={item} onOpen={() => onOpen(item)} onCopy={() => onCopy(item)} extraAction={renderActions(item)} />)}</div>{items.length === 0 ? <EmptyState description={emptyText} className="py-16" /> : null}</div>;
}
