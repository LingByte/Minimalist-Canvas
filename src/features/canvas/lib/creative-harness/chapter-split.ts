export type SplitChapter = { number: number; title: string; body: string };

/** Split imported manuscripts on 第N章 / Chapter N headings. */
export function splitImportedChapters(source: string): SplitChapter[] {
    const text = source.replace(/\r\n/g, "\n").trim();
    if (!text) return [];
    const heading = /(?:^|\n)[ \t]*(?:#{1,3}[ \t]*)?(第\s*(\d+)\s*章[^\n]*|Chapter\s+(\d+)[^\n]*)/gi;
    const matches = [...text.matchAll(heading)];
    if (!matches.length) {
        return [{ number: 1, title: "导入", body: text }];
    }
    const out: SplitChapter[] = [];
    for (let i = 0; i < matches.length; i++) {
        const match = matches[i];
        const start = match.index ?? 0;
        const end = i + 1 < matches.length ? (matches[i + 1].index ?? text.length) : text.length;
        const number = Number(match[2] || match[3] || i + 1);
        const title = (match[1] || `第${number}章`).trim();
        const body = text.slice(start, end).trim();
        if (body) out.push({ number, title, body });
    }
    return out;
}
