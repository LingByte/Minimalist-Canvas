import { describe, expect, it } from "vitest";

import { WATERMARK_PRODUCT_LOGO } from "@canvas/lib/watermark/apply-image-watermark";

import { buildWatermarkApplyInput, isWatermarkReady, resolveWatermarkLogoUrl, type ImageWatermarkSettings } from "./use-watermark-store";

const base: ImageWatermarkSettings = {
    enabled: true,
    text: "至简画布",
    logoMode: "product",
    logoDataUrl: "",
    template: "inline",
    effect: "classic",
    placement: "bottom-end",
    opacity: 0.72,
    style: "stroke",
    rotate: 0,
    fontId: "system-sans",
    fontSize: 32,
};

describe("watermark store helpers", () => {
    it("resolves product / custom / off logos", () => {
        expect(resolveWatermarkLogoUrl(base)).toBe(WATERMARK_PRODUCT_LOGO);
        expect(resolveWatermarkLogoUrl({ ...base, logoMode: "off" })).toBe("");
        expect(resolveWatermarkLogoUrl({ ...base, logoMode: "custom", logoDataUrl: "data:image/png;base64,xx" })).toBe(
            "data:image/png;base64,xx",
        );
    });

    it("builds apply input and readiness", () => {
        expect(isWatermarkReady({ ...base, enabled: false })).toBe(false);
        expect(isWatermarkReady(base)).toBe(true);
        const input = buildWatermarkApplyInput(base, { fontSizeScale: 2 });
        expect(input.text).toBe("至简画布");
        expect(input.fontSize).toBe(64);
        expect(input.logoUrl).toBeTruthy();
    });
});
