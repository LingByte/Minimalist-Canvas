import { useMemo, useState } from "react";
import { Input, Tag } from "antd";
import { useTranslation } from "react-i18next";

import { ALL_PROMPTS_OPTION } from "@canvas/services/api/prompts";
import { cn } from "@canvas/lib/utils";

export const PROMPT_TAG_PREVIEW_LIMIT = 40;
export const PROMPT_TAG_SEARCH_LIMIT = 80;

export function previewPromptTags(tags: string[], selected: string[], query: string) {
    const normalized = query.trim().toLowerCase();
    const pool = tags.filter((tag) => tag !== ALL_PROMPTS_OPTION);
    const matched = normalized ? pool.filter((tag) => tag.toLowerCase().includes(normalized)) : pool;
    const limit = normalized ? PROMPT_TAG_SEARCH_LIMIT : PROMPT_TAG_PREVIEW_LIMIT;
    const visible = new Set(selected.filter(Boolean));
    for (const tag of matched) {
        if (visible.size >= limit) break;
        visible.add(tag);
    }
    for (const tag of selected) {
        if (tag) visible.add(tag);
    }
    return {
        tags: [ALL_PROMPTS_OPTION, ...pool.filter((tag) => visible.has(tag)), ...selected.filter((tag) => tag && !pool.includes(tag))],
        hiddenCount: matched.filter((tag) => !visible.has(tag)).length,
    };
}

export function PromptTagFilter({
    tags,
    selected,
    onToggle,
}: {
    tags: string[];
    selected: string[];
    onToggle: (tag: string) => void;
}) {
    const { t } = useTranslation();
    const [query, setQuery] = useState("");
    const preview = useMemo(() => previewPromptTags(tags, selected, query), [query, selected, tags]);

    return (
        <div>
            <div className="mb-2 text-xs font-semibold uppercase tracking-widest text-stone-400 dark:text-stone-500">{t("prompts.tags")}</div>
            <Input
                size="small"
                allowClear
                value={query}
                placeholder={t("prompts.tagSearch")}
                onChange={(event) => setQuery(event.target.value)}
                className="mb-2"
            />
            <div className="flex flex-wrap gap-1.5">
                {preview.tags.map((tag) => {
                    const active = tag === ALL_PROMPTS_OPTION ? selected.length === 0 : selected.includes(tag);
                    return (
                        <Tag.CheckableTag key={tag} checked={active} className={cn("prompt-filter-tag", active && "is-active")} onChange={() => onToggle(tag)}>
                            {tag === ALL_PROMPTS_OPTION ? t("common.all") : tag}
                        </Tag.CheckableTag>
                    );
                })}
            </div>
            {preview.hiddenCount > 0 ? <p className="mt-2 text-xs text-stone-400 dark:text-stone-500">{t("prompts.tagMore", { count: preview.hiddenCount })}</p> : null}
        </div>
    );
}
