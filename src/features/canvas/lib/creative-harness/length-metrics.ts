/** Word/character telemetry. Never truncate prose because of a miss. */

export function countGlyphs(text: string): { zhChars: number; enWords: number; glyphs: number } {
    const stripped = text.replace(/```[\s\S]*?```/g, "").replace(/^#.+$/gm, "");
    const zhChars = (stripped.match(/[\u4e00-\u9fff]/g) || []).length;
    const enWords = (stripped.match(/[A-Za-z]+(?:'[A-Za-z]+)?/g) || []).length;
    return { zhChars, enWords, glyphs: stripped.replace(/\s+/g, "").length };
}

export function lengthObservation(actual: number, target?: number): string | undefined {
    if (!target || target < 1) return undefined;
    const lo = Math.round(target * 0.7);
    const hi = Math.round(target * 1.35);
    if (actual < lo) return `字数 ${actual} 低于目标区间 ${lo}-${hi}（目标 ${target}）；已保存，未截断。`;
    if (actual > hi) return `字数 ${actual} 高于目标区间 ${lo}-${hi}（目标 ${target}）；已保存，未截断。`;
    return `字数 ${actual}，落在目标区间 ${lo}-${hi}。`;
}
