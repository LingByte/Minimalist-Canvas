import { joinEpisodes, splitEpisodes, type ScriptEpisode } from "./episode-parse";

const HTMLISH = /<\/?(?:p|br|b|strong|em|i|a|div|span|h[1-6])\b[^>]*>/gi;

/** Strip HTML wrappers common in exported screenplay dumps. */
export function stripScreenplayHtml(text: string) {
    return text
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(HTMLISH, "")
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/\n{3,}/g, "\n\n");
}

/**
 * Rewrite English / marker episode headings into `第N集` so splitEpisodes works.
 */
export function normalizeEpisodeHeadings(content: string) {
    const cleaned = stripScreenplayHtml(content);
    const lines = cleaned.split("\n");
    const out: string[] = [];
    for (const line of lines) {
        const trimmed = line.trim();
        if (/end\s+of\s+episode\s*\d+/i.test(trimmed) || /^↑\s*contents$/i.test(trimmed) || /^#?\s*contents\s*$/i.test(trimmed)) {
            continue;
        }
        const en = trimmed.match(/^(?:#{1,6}\s*)?(?:\*\*)?episode\s+(\d+)\s*(?:[:：.]\s*(.*))?$/i);
        if (en) {
            const title = (en[2] || "").replace(/\*+/g, "").trim();
            out.push(title ? `第${en[1]}集 ${title}` : `第${en[1]}集`);
            continue;
        }
        const marker = trimmed.match(/^<<<\s*EP\s*:\s*(\d+)\s*>>>/i);
        if (marker) {
            out.push(`第${marker[1]}集`);
            continue;
        }
        const ep = trimmed.match(/^EP\s*[.．:：]?\s*(\d+)\s*$/i);
        if (ep) {
            out.push(`第${ep[1]}集`);
            continue;
        }
        out.push(line);
    }
    return out.join("\n").trim();
}

/**
 * Compact dumps often paste dialogue / △ actions on one line.
 * Insert newlines before action markers and speaker cues.
 */
export function normalizeScreenplayLineBreaks(content: string) {
    let text = stripScreenplayHtml(content).replace(/\r\n/g, "\n");
    // Mid-line episode markers
    text = text.replace(/([^\n])\s*((?:#{1,3}\s*)?第\s*\d+\s*集)/g, "$1\n$2");
    text = text.replace(/([^\n])\s*(<<<\s*EP\s*:\s*\d+\s*>>>)/gi, "$1\n$2");
    // Action beats
    text = text.replace(/([^\n])\s*(△)/g, "$1\n$2");
    // Scene slug mid-line: 1-1 日 外 / 1-2 夜 内
    text = text.replace(/([^\n])\s+(\d{1,3}\s*[-–—]\s*\d{1,3}\s+(?:日|夜|晨|傍晚)\s+(?:内|外))/g, "$1\n$2");
    // Speaker lines: 陈建国: / 周秀珍（OS）：
    text = text.replace(
        /([^\n])\s+((?:[\u4e00-\u9fffA-Za-z·]{1,12})(?:（[^）]{0,24}）|\([^)]{0,24}\))?[：:])/g,
        "$1\n$2",
    );
    return text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function previewImportedEpisodes(content: string): ScriptEpisode[] {
    return splitEpisodes(normalizeEpisodeHeadings(normalizeScreenplayLineBreaks(content)));
}

/**
 * Local normalize + episode split. If still a single blob, wrap as 第1集.
 */
export function splitImportedScreenplay(content: string): {
    content: string;
    episodes: ScriptEpisode[];
} {
    const raw = content.trim();
    if (!raw) throw new Error("empty");
    const normalized = normalizeEpisodeHeadings(normalizeScreenplayLineBreaks(raw));
    let episodes = splitEpisodes(normalized);
    if (episodes.length >= 2) {
        const joined = joinEpisodes(episodes.map((episode) => ({ ...episode, text: episode.text.trim() })));
        return { content: joined, episodes: splitEpisodes(joined) };
    }
    // Single block — still apply line breaks; treat as episode 1 if no heading.
    if (!/^第\s*\d+\s*集/m.test(normalized)) {
        const wrapped = `第1集\n${normalized}`;
        episodes = splitEpisodes(wrapped);
        return { content: wrapped, episodes };
    }
    return { content: normalized, episodes };
}
