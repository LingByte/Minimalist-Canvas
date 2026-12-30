import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(rel: string) {
    return fs.readFileSync(path.join(root, rel), "utf8");
}

describe("regression: workbench logs and usage meters", () => {
    it("paginates image and video generation history", () => {
        const image = read("src/features/canvas/pages/image/index.tsx");
        expect(image).toContain("IMAGE_LOG_PAGE_SIZE = 20");
        expect(image).toContain("workbench.logPage");
        expect(image).toContain("onPageChange");
        expect(image).not.toContain("limit: 10");

        const video = read("src/features/canvas/pages/video/index.tsx");
        expect(video).toContain("VIDEO_LOG_PAGE_SIZE = 20");
        expect(video).toContain("workbench.logPage");
        expect(video).not.toContain("limit: 10");
    });

    it("shows usage type filters, token breakdown, and duration", () => {
        const usage = read("src/features/canvas/pages/usage/index.tsx");
        expect(usage).toContain("recentCapability");
        expect(usage).toContain("TokenMeterCell");
        expect(usage).toContain("usage.tokenDetail.title");
        expect(usage).not.toContain("usage.subtitle");
        expect(usage).not.toContain("usage.storageHint");
        expect(usage).toContain("usage.columns.duration");
        expect(usage).toContain("whitespace-nowrap");
        expect(usage).toContain("avgDurationMs");

        const meter = read("src/features/canvas/services/usage-meter.ts");
        expect(meter).toContain("avgDurationMs");
        expect(meter).toContain("cachedContentTokenCount");
    });
});
