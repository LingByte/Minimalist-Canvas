import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
    buildWatermarkApplyInput,
    isWatermarkReady,
    resolveWatermarkLogoUrl,
    useWatermarkStore,
} from "@canvas/stores/use-watermark-store";
import { WATERMARK_PRODUCT_LOGO } from "@canvas/lib/watermark/apply-image-watermark";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(rel: string) {
    return fs.readFileSync(path.join(root, rel), "utf8");
}

describe("regression: watermark wiring", () => {
    it("defaults brand text and product logo mode", () => {
        const state = useWatermarkStore.getState();
        expect(state.enabled).toBe(false);
        expect(state.text).toBe("至简画布");
        expect(state.logoMode).toBe("product");
        expect(state.template).toBe("inline");
        expect(state.effect).toBe("classic");
        expect(state.placement).toBe("bottom-end");
        expect(state.opacity).toBe(0.72);
        expect(resolveWatermarkLogoUrl(state)).toBe(WATERMARK_PRODUCT_LOGO);
        expect(isWatermarkReady({ ...state, enabled: true })).toBe(true);
        expect(buildWatermarkApplyInput(state).text).toBe("至简画布");
    });

    it("persists under image-watermark-v3 with v1/v2 migration fallback", () => {
        const store = read("src/features/canvas/stores/use-watermark-store.ts");
        expect(store).toContain('minimalist-canvas:image-watermark-v3');
        expect(store).toContain('minimalist-canvas:image-watermark-v2');
        expect(store).toContain('minimalist-canvas:image-watermark-v1');
        expect(store).toContain("export function buildWatermarkApplyInput");
        expect(store).toContain("export function isWatermarkReady");
    });

    it("hooks watermark into config modal and image download", () => {
        const modal = read("src/features/canvas/components/layout/app-config-modal.tsx");
        expect(modal).toContain("WorkbenchWatermarkPanel");
        expect(modal).toContain('data-tour="config-watermark-panel"');

        const imagePage = read("src/features/canvas/pages/image/index.tsx");
        expect(imagePage).toContain("applyImageWatermark");
        expect(imagePage).toContain("buildWatermarkApplyInput");
        expect(imagePage).toContain("withWatermark && isWatermarkReady");
        expect(imagePage).toContain('t("watermark.downloaded")');
    });
});
