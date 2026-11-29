/** Clean-room commercial/AIGC heuristics — not a copy of any third-party detector. */

const STOCK_PHRASES = [
    "不禁",
    "仿佛",
    "空气仿佛凝固",
    "眼神深处",
    "嘴角微微",
    "心中一动",
    "倒吸一口凉气",
    "缓缓开口",
    "目光深邃",
    "不可名状",
    "一抹",
    "淡淡一笑",
    "与此同时",
    "值得一提的是",
];

export type HeuristicFlag = { kind: string; detail: string; weight: number };

export function heuristicAigcScan(text: string): { score: number; flags: HeuristicFlag[] } {
    const flags: HeuristicFlag[] = [];
    const body = text.replace(/\s+/g, " ").trim();
    if (!body) return { score: 0, flags };

    for (const phrase of STOCK_PHRASES) {
        const n = countOccurrences(body, phrase);
        if (n >= 2) flags.push({ kind: "stock-phrase", detail: `「${phrase}」出现 ${n} 次`, weight: Math.min(12, n * 3) });
    }

    const sentences = body.split(/[。！？!?\n]+/).map((s) => s.trim()).filter((s) => s.length >= 8);
    if (sentences.length >= 8) {
        const lengths = sentences.map((s) => s.length);
        const mean = lengths.reduce((a, b) => a + b, 0) / lengths.length;
        const variance = lengths.reduce((a, b) => a + (b - mean) ** 2, 0) / lengths.length;
        const cv = mean ? Math.sqrt(variance) / mean : 1;
        if (cv < 0.22) flags.push({ kind: "flat-rhythm", detail: `句长变异系数 ${cv.toFixed(2)}，节奏过匀`, weight: 14 });
    }

    const trigrams = new Map<string, number>();
    const tokens = body.replace(/[^\u4e00-\u9fffA-Za-z0-9]/g, " ").split(/\s+/).filter(Boolean);
    for (let i = 0; i < tokens.length - 2; i++) {
        const key = `${tokens[i]} ${tokens[i + 1]} ${tokens[i + 2]}`;
        trigrams.set(key, (trigrams.get(key) || 0) + 1);
    }
    const repeats = [...trigrams.entries()].filter(([, n]) => n >= 3).slice(0, 6);
    if (repeats.length) {
        flags.push({
            kind: "ngram-repeat",
            detail: repeats.map(([k, n]) => `${k}×${n}`).join("；"),
            weight: Math.min(18, repeats.length * 4),
        });
    }

    const score = Math.min(100, flags.reduce((sum, f) => sum + f.weight, 0));
    return { score, flags };
}

function countOccurrences(hay: string, needle: string): number {
    if (!needle) return 0;
    let n = 0;
    let from = 0;
    while (from <= hay.length) {
        const i = hay.indexOf(needle, from);
        if (i < 0) break;
        n += 1;
        from = i + needle.length;
    }
    return n;
}
