import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
    CONFIG_ONBOARDING_STEPS,
    CONFIG_ONBOARDING_STORAGE_KEY,
} from "@canvas/stores/use-config-onboarding-store";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(rel: string) {
    return fs.readFileSync(path.join(root, rel), "utf8");
}

describe("regression: config onboarding tour", () => {
    it("keeps the 7-step storage key and step contract", () => {
        expect(CONFIG_ONBOARDING_STORAGE_KEY).toBe("minimalist-canvas:config-onboarding-v1");
        expect(CONFIG_ONBOARDING_STEPS).toEqual([
            "welcome",
            "settings",
            "channels",
            "baseUrl",
            "apiKey",
            "preferences",
            "done",
        ]);
        expect(CONFIG_ONBOARDING_STEPS).not.toContain("retention");
        expect(CONFIG_ONBOARDING_STEPS).not.toContain("generationLogs");
    });

    it("anchors spotlight targets to shipped data-tour selectors", () => {
        const tour = read("src/features/canvas/components/layout/config-onboarding-tour.tsx");
        expect(tour).toContain('data-tour="config-settings-button"');
        expect(tour).toContain('data-tour="config-channel-item"');
        expect(tour).toContain('data-tour="config-channels-panel"');
        expect(tour).toContain('data-tour="config-channel-base-url"');
        expect(tour).toContain('data-tour="config-channel-api-key"');
        expect(tour).toContain('data-tour="config-preferences-panel"');
        expect(tour).toContain('data-tour="config-tab-preferences"');
        expect(tour).toContain('.get("configTour") === "1"');
    });

    it("mounts the tour off landing routes and localizes every step", () => {
        const layout = read("src/features/canvas/layouts/user-layout.tsx");
        expect(layout).toContain("ConfigOnboardingTour");
        expect(layout).toContain('pathname === "/" || pathname === "/changelog"');
        expect(layout).toContain("{!isLanding ? (");

        const zh = read("src/features/canvas/i18n/locales/zh-CN.ts");
        for (const step of CONFIG_ONBOARDING_STEPS) {
            expect(zh).toContain(`${step}:`);
        }
        expect(zh).toMatch(/welcome:[\s\S]*title:\s*"先认识一下配置"/);
    });
});
