import { describe, expect, it } from "vitest";

import {
    clampWatermarkFontSize,
    clampWatermarkOpacity,
    normalizeWatermarkEffect,
    normalizeWatermarkTemplate,
} from "./apply-image-watermark";

describe("watermark normalize helpers", () => {
    it("clamps opacity and font size", () => {
        expect(clampWatermarkOpacity(2)).toBe(1);
        expect(clampWatermarkOpacity(-1)).toBe(0.05);
        expect(clampWatermarkOpacity("nope", 0.5)).toBe(0.5);
        expect(clampWatermarkFontSize(4)).toBe(8);
        expect(clampWatermarkFontSize(999)).toBe(200);
    });

    it("normalizes template and effect ids", () => {
        expect(normalizeWatermarkTemplate("stack")).toBe("stack");
        expect(normalizeWatermarkTemplate("nope")).toBe("inline");
        expect(normalizeWatermarkEffect("neon")).toBe("neon");
        expect(normalizeWatermarkEffect("unknown", "stroke")).toBe("classic");
    });
});
