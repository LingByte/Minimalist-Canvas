import { inspectLibraryBook, loadLibraryReferenceSample } from "@canvas/lib/creative-harness/library-reference";
import { readNovelChapter } from "@canvas/services/novel-library";

import { EPISODES_BY_LENGTH, type EpisodeLength } from "./catalog-tags";
import { splitEpisodes } from "./episode-parse";
import type { ScriptRecord, ScriptWorkspace } from "./types";

export type NovelAdaptDraft = {
    title: string;
    author: string;
    synopsis: string;
    excerpt: string;
    toc: string[];
    totalChapters: number;
};

export type NovelAdaptParams = {
    episodeLength: EpisodeLength;
    episodes?: number;
    genre?: string;
    adaptationMode?: "faithful" | "core" | "reframe";
};

const SCREENPLAY_MARK = /(?:^|\n)\s*△|(?:^|\n)\s*人物[：:]|(?:^|\n)\s*\d+\s*[-–—]\s*\d+\s+/;
const INTRO_TITLE = /^(?:简介|内容简介|作品简介|书籍简介|内容介绍|文案)$/;

export function looksLikeScreenplay(content: string) {
    return SCREENPLAY_MARK.test(content);
}

export function isNovelDumpContent(content: string) {
    const trimmed = content.trim();
    if (!trimmed) return false;
    if (looksLikeScreenplay(trimmed)) return false;
    const episodes = splitEpisodes(trimmed);
    if (episodes.length >= 2) return true;
    return (
        /(?:^|\n)\s*(?:#{1,3}\s*)?第[\s0-9零〇一二三四五六七八九十百千万两]+[章回节]/.test(trimmed) ||
        trimmed.length > 8000
    );
}

export function defaultAdaptEpisodes(length: EpisodeLength = "long") {
    return EPISODES_BY_LENGTH[length] || 60;
}

export function plannedAdaptEpisodes(current?: number, length: EpisodeLength = "long") {
    if (current && current > 0 && current <= 120) return current;
    return defaultAdaptEpisodes(length);
}

function synopsisFromDump(content: string) {
    const episodes = splitEpisodes(content);
    const intro = episodes.find((episode) => INTRO_TITLE.test(episode.title) || episode.title.includes("简介"));
    if (intro) {
        return intro.text
            .split("\n")
            .slice(1)
            .join("\n")
            .trim();
    }
    return content.trim().slice(0, 2500);
}

export function migrateFanqieRecord(record: ScriptRecord): ScriptRecord {
    if (record.source !== "fanqie") return record;
    const workspace = record.workspace || {};
    if (looksLikeScreenplay(record.content)) {
        return {
            ...record,
            workspace: {
                ...workspace,
                writingMode: workspace.writingMode || "adapt",
            },
        };
    }
    if (!isNovelDumpContent(record.content) && workspace.writingMode === "adapt") {
        return {
            ...record,
            workspace: {
                ...workspace,
                episodes: plannedAdaptEpisodes(workspace.episodes, workspace.episodeLength || "long"),
            },
        };
    }
    if (!isNovelDumpContent(record.content) && !record.content.trim()) {
        return {
            ...record,
            workspace: {
                ...workspace,
                writingMode: "adapt",
                episodes: plannedAdaptEpisodes(workspace.episodes, workspace.episodeLength || "long"),
            },
        };
    }
    if (!isNovelDumpContent(record.content)) return record;

    const outline = workspace.outline?.trim() || synopsisFromDump(record.content);
    return {
        ...record,
        content: "",
        workspace: {
            ...workspace,
            writingMode: "adapt",
            outline: outline || undefined,
            idea: workspace.idea || outline || undefined,
            episodeLength: workspace.episodeLength || "long",
            episodes: plannedAdaptEpisodes(
                workspace.episodes && workspace.episodes <= 120 ? workspace.episodes : undefined,
                workspace.episodeLength || "long",
            ),
            referenceExcerpt: workspace.referenceExcerpt || record.content.trim().slice(0, 12_000) || undefined,
        },
    };
}

export function workspaceFromNovelAdapt(
    draft: NovelAdaptDraft,
    path: string,
    params: NovelAdaptParams,
): ScriptWorkspace {
    const episodeLength = params.episodeLength || "long";
    const outline = draft.synopsis.trim();
    return {
        writingMode: "adapt",
        idea: outline || draft.title,
        style: params.genre?.trim() || undefined,
        theme: params.genre?.trim() || undefined,
        episodeLength,
        episodes: params.episodes || defaultAdaptEpisodes(episodeLength),
        outline: outline || undefined,
        referenceBookId: path,
        referenceBookPath: path,
        referenceBookTitle: draft.title,
        referenceExcerpt: draft.excerpt,
        adaptationMode: params.adaptationMode || "core",
        skillNames: ["novel-outline", "novel-characters", "novel-script"],
    };
}

export async function loadNovelAdaptSource(libraryPath: string): Promise<NovelAdaptDraft> {
    const path = libraryPath.trim();
    if (!path) throw new Error("libraryPath required");

    const book = await inspectLibraryBook(path);
    const toc = book.chapters.map((chapter, index) => chapter.title || `第${index + 1}章`);
    let synopsis = "";
    const introIndex = book.chapters.findIndex((chapter) => INTRO_TITLE.test((chapter.title || "").trim()));
    if (introIndex >= 0) {
        const intro = await readNovelChapter(path, book.chapters[introIndex]!.index);
        synopsis = (intro.text || "").trim();
    }

    const sample = await loadLibraryReferenceSample(path, {
        strategy: "spread",
        maxChapters: 24,
        maxChars: 36_000,
    });
    if (!synopsis) synopsis = sample.text.trim().slice(0, 2500);

    const excerpt = [
        `书名：${book.title || sample.title}`,
        book.author ? `作者：${book.author}` : "",
        `总章数：${book.chapters.length}`,
        "",
        "【目录】",
        toc.slice(0, 80).join("\n"),
        toc.length > 80 ? `……共 ${toc.length} 章` : "",
        "",
        synopsis ? `【简介】\n${synopsis}` : "",
        "",
        "【抽样正文】",
        sample.text.trim(),
        sample.truncated ? "\n（正文已抽样，改编时按目录与抽样把握主线，不要按章号直接分集。）" : "",
    ]
        .filter((line) => line !== "")
        .join("\n");

    return {
        title: book.title || sample.title || "未命名",
        author: book.author || sample.author || "",
        synopsis,
        excerpt,
        toc,
        totalChapters: book.chapters.length,
    };
}
