import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(rel: string) {
    return fs.readFileSync(path.join(root, rel), "utf8");
}

describe("regression: aeris landing / home", () => {
    it("routes home through AerisLanding with brand + release URL", () => {
        expect(read("src/features/canvas/pages/home/index.tsx")).toContain("<AerisLanding />");
        const landing = read("src/features/canvas/pages/home/aeris-landing.tsx");
        expect(landing).toContain('HOME_INTRO_SEEN_KEY = "minimalist-canvas:home-intro-seen-v1"');
        expect(landing).toContain(
            'GITHUB_RELEASES_URL = "https://github.com/LingByte/Minimalist-Canvas/releases"',
        );
        expect(landing).toContain("EXIT_NAV_MS = 380");
        expect(landing).toContain('navigate("/canvas")');
        expect(landing).toContain('t("home.productName")');
    });

    it("ships product stack imagery used by the landing", () => {
        const landing = read("src/features/canvas/pages/home/aeris-landing.tsx");
        for (const shot of [
            "/images/home/product-stack-1.jpg",
            "/images/home/product-stack-2.jpg",
            "/images/home/product-stack-3.jpg",
            "/images/home/product-stack-4.jpg",
            "/images/home/product-stack-5.jpg",
        ]) {
            expect(landing).toContain(shot);
            expect(fs.existsSync(path.join(root, "public", shot))).toBe(true);
        }
    });

    it("localizes hero copy", () => {
        const zh = read("src/features/canvas/i18n/locales/zh-CN.ts");
        expect(zh).toContain('productName: "至简画布"');
        expect(zh).toContain('aerisTagline: "至简即道，创造未来。"');
        expect(zh).toContain('enterCanvas: "进入工作台"');
        const en = read("src/features/canvas/i18n/locales/en-US.ts");
        expect(en).toContain('productName: "Minimalist Canvas"');
        expect(en).toContain("enterCanvas:");
    });
});
