/** Chapter-level context / trace bills — what entered the model and why. */

export type ContextLayer = {
    id: string;
    path?: string;
    protection: "protected" | "compressible" | "retrieved";
    chars: number;
    excerpt?: string;
};

export type RetrievalHitBill = {
    path: string;
    score?: number;
    purpose?: string;
    excerptChars: number;
};

export type ChapterContextBill = {
    version: 1;
    chapterNumber: number;
    title: string;
    at: string;
    instruction?: string;
    targetWords?: number;
    plan?: Record<string, unknown>;
    layers: ContextLayer[];
    retrieval: {
        query: string;
        engine?: string;
        hits: RetrievalHitBill[];
    };
    packageChars: number;
};

export type ChapterTraceBill = {
    version: 1;
    chapterNumber: number;
    at: string;
    crew: unknown;
    metrics?: { zhChars: number; enWords: number; glyphs: number };
    length?: {
        target?: number;
        softLo?: number;
        softHi?: number;
        hardLo?: number;
        hardHi?: number;
        actual: number;
        inSoftRange?: boolean;
        inHardRange?: boolean;
        note?: string;
    };
    reconciliationRequired?: boolean;
    observations?: string[];
};

export function buildLengthBill(actual: number, target?: number) {
    if (!target || target < 1) {
        return { actual, note: undefined as string | undefined };
    }
    const softLo = Math.round(target * 0.85);
    const softHi = Math.round(target * 1.15);
    const hardLo = Math.round(target * 0.7);
    const hardHi = Math.round(target * 1.35);
    const inSoftRange = actual >= softLo && actual <= softHi;
    const inHardRange = actual >= hardLo && actual <= hardHi;
    let note: string;
    if (actual < hardLo) note = `字数 ${actual} 低于硬区间 ${hardLo}-${hardHi}（目标 ${target}）；已保存，未截断。`;
    else if (actual > hardHi) note = `字数 ${actual} 高于硬区间 ${hardLo}-${hardHi}（目标 ${target}）；已保存，未截断。`;
    else if (!inSoftRange) note = `字数 ${actual} 在硬区间内，但偏离软区间 ${softLo}-${softHi}（目标 ${target}）。`;
    else note = `字数 ${actual}，落在软区间 ${softLo}-${softHi}。`;
    return { actual, target, softLo, softHi, hardLo, hardHi, inSoftRange, inHardRange, note };
}

export function runtimeChapterPad(n: number) {
    return String(n).padStart(2, "0");
}
