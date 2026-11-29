/** Word/character telemetry. Never truncate prose because of a miss. */

import { buildLengthBill } from "./chapter-runtime";

export function countGlyphs(text: string): { zhChars: number; enWords: number; glyphs: number } {
    const stripped = text.replace(/```[\s\S]*?```/g, "").replace(/^#.+$/gm, "");
    const zhChars = (stripped.match(/[\u4e00-\u9fff]/g) || []).length;
    const enWords = (stripped.match(/[A-Za-z]+(?:'[A-Za-z]+)?/g) || []).length;
    return { zhChars, enWords, glyphs: stripped.replace(/\s+/g, "").length };
}

export function lengthObservation(actual: number, target?: number): string | undefined {
    return buildLengthBill(actual, target).note;
}

export { buildLengthBill };
