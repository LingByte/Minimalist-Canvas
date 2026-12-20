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

/**
 * Substantive character count for a markdown document: drops fenced code, HTML tags,
 * heading/table/emphasis syntax and whitespace. Used to tell a real foundation document
 * from a one-line placeholder template without judging content quality.
 */
export function substanceLength(markdown: string): number {
    return markdown
        .replace(/```[\s\S]*?```/g, "")
        .replace(/<[^>]+>/g, "")
        .replace(/[#|*\-`>\s_=:]/g, "").length;
}

/**
 * Minimum substance for a foundation document produced by create_book. Real architect
 * output is thousands of characters; the fallback templates are under 20. Only catches
 * the degraded "valid JSON with empty fields" case.
 */
export const FOUNDATION_MIN_SUBSTANCE = 120;

/** Below this the hook pool is a bare table header (≈11 chars) with no rows. */
export const HOOKS_MIN_SUBSTANCE = 16;

export { buildLengthBill };
