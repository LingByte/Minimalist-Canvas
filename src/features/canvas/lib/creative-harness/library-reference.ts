/**
 * Load sample / batch text from a locally downloaded novel for
 * style / materials / import / adaptation pipelines.
 *
 * Long books (hundreds–thousands of chapters):
 * - style / canon / imitation → spread sample across head / mid / tail
 * - material / chapters → batched full-book indexing (not one LLM context)
 */
import { openNovelBook, readNovelChapter, type NovelBookView } from "@canvas/services/novel-library";

export type LibrarySampleStrategy = "head" | "spread" | "range";

export type LibraryReferenceLoadOpts = {
    /** 0-based inclusive start chapter index (range strategy). */
    chapterStart?: number;
    /** 0-based inclusive end chapter index (range strategy). */
    chapterEnd?: number;
    /** Cap total characters in the returned sample (default 64_000). */
    maxChars?: number;
    /** Cap chapters in the returned sample (default 16). */
    maxChapters?: number;
    /**
     * head = first N chapters
     * spread = head + evenly spaced mid + tail (best for long books / style)
     * range = chapterStart..chapterEnd
     */
    strategy?: LibrarySampleStrategy;
};

export type LibraryReferenceSample = {
    path: string;
    title: string;
    author: string;
    format: string;
    text: string;
    chaptersUsed: number;
    chapterIndexes: number[];
    truncated: boolean;
    totalChapters: number;
    strategy: LibrarySampleStrategy;
};

export function slugifyReferenceTitle(title: string): string {
    return (
        title
            .replace(/[^\w\u4e00-\u9fff.-]+/g, "_")
            .replace(/_+/g, "_")
            .replace(/^_|_$/g, "")
            .slice(0, 48) || "reference"
    );
}

/** Pick chapter indexes for long-book style sampling without reading the whole book. */
export function pickChapterIndexes(
    total: number,
    maxChapters: number,
    strategy: LibrarySampleStrategy,
    range?: { start?: number; end?: number },
): number[] {
    if (total <= 0) return [];
    const cap = Math.max(1, Math.min(maxChapters, total));

    if (strategy === "range") {
        const start = Math.max(0, Math.min(total - 1, Number(range?.start) || 0));
        const end = Math.max(start, Math.min(total - 1, range?.end != null ? Number(range.end) : total - 1));
        const out: number[] = [];
        for (let i = start; i <= end && out.length < cap; i += 1) out.push(i);
        return out;
    }

    if (strategy === "head" || total <= cap) {
        return Array.from({ length: Math.min(cap, total) }, (_, i) => i);
    }

    // spread: 2 head + 2 tail + evenly spaced middle
    const set = new Set<number>();
    set.add(0);
    if (total > 1) set.add(1);
    set.add(total - 1);
    if (total > 2) set.add(total - 2);

    const remaining = Math.max(0, cap - set.size);
    if (remaining > 0 && total > 4) {
        const lo = 2;
        const hi = total - 3;
        if (hi >= lo) {
            for (let k = 0; k < remaining; k += 1) {
                const t = remaining === 1 ? 0.5 : k / (remaining - 1);
                const idx = lo + Math.round(t * (hi - lo));
                set.add(idx);
            }
        }
    }

    return [...set].sort((a, b) => a - b).slice(0, cap);
}

export async function inspectLibraryBook(libraryPath: string): Promise<NovelBookView> {
    const path = libraryPath.trim();
    if (!path) throw new Error("libraryPath required");
    return openNovelBook(path);
}

export async function loadLibraryReferenceSample(
    libraryPath: string,
    opts: LibraryReferenceLoadOpts = {},
): Promise<LibraryReferenceSample> {
    const path = libraryPath.trim();
    if (!path) throw new Error("libraryPath required");

    const book = await openNovelBook(path);
    const total = book.chapters.length;
    const maxChars = Math.max(2000, Math.min(Number(opts.maxChars) || 64_000, 240_000));
    const maxChapters = Math.max(1, Math.min(Number(opts.maxChapters) || 16, 120));
    const strategy: LibrarySampleStrategy = opts.strategy || "spread";

    const indexes = pickChapterIndexes(total, maxChapters, strategy, {
        start: opts.chapterStart,
        end: opts.chapterEnd,
    });

    const parts: string[] = [];
    const used: number[] = [];
    let truncated = indexes.length < total || strategy !== "range";
    let charTotal = 0;

    for (const i of indexes) {
        const chapter = await readNovelChapter(path, i);
        const block = `# ${chapter.title || `第${i + 1}章`}\n\n${(chapter.text || "").trim()}\n`;
        if (charTotal + block.length > maxChars && parts.length) {
            truncated = true;
            break;
        }
        parts.push(block);
        used.push(i);
        charTotal += block.length;
        if (charTotal >= maxChars) {
            truncated = true;
            break;
        }
    }

    if (!parts.length) throw new Error("no chapters readable from library book");

    return {
        path: book.path || path,
        title: book.title || "未命名",
        author: book.author || "",
        format: book.format,
        text: parts.join("\n"),
        chaptersUsed: used.length,
        chapterIndexes: used,
        truncated: truncated || used.length < total,
        totalChapters: total,
        strategy,
    };
}

export type LibraryBatchProgress = {
    done: number;
    total: number;
    batch: number;
};

/**
 * Read a contiguous chapter range (for full-book material / chapter import).
 * Caller writes to disk; we never return the whole 700-chapter string at once.
 */
export async function loadLibraryChapterBatch(
    libraryPath: string,
    startIndex: number,
    count: number,
): Promise<Array<{ index: number; title: string; body: string }>> {
    const path = libraryPath.trim();
    const book = await openNovelBook(path);
    const start = Math.max(0, startIndex);
    const end = Math.min(book.chapters.length, start + Math.max(1, count));
    const out: Array<{ index: number; title: string; body: string }> = [];
    for (let i = start; i < end; i += 1) {
        const chapter = await readNovelChapter(path, i);
        out.push({
            index: i,
            title: chapter.title || `第${i + 1}章`,
            body: (chapter.text || "").trim(),
        });
    }
    return out;
}
