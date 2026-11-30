import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(rel: string) {
    return fs.readFileSync(path.join(root, rel), "utf8");
}

const MISSING_PLATFORM_RE =
    /None of the fallback platforms\|was not found in the response `platforms`/;

describe("regression: app updater", () => {
    it("schedules auto-update after leaving the marketing landing", () => {
        const layout = read("src/features/canvas/layouts/user-layout.tsx");
        expect(layout).toContain("scheduleAutoUpdateCheck");
        expect(layout).toContain("if (isLanding) return");
        expect(layout).toContain("scheduleAutoUpdateCheck()");
    });

    it("keeps missing-platform detection aligned across updater paths", () => {
        const updater = read("src/features/canvas/services/app-updater.ts");
        const versionCheck = read("src/features/canvas/hooks/use-version-check.ts");
        expect(updater).toMatch(MISSING_PLATFORM_RE);
        expect(versionCheck).toContain("isMissingPlatformError");
        expect(versionCheck).toContain("formatUpdaterError");
        expect(updater).toContain("https://github.com/LingByte/Minimalist-Canvas/releases/latest");
        expect(updater).toContain('t("version.updateAvailable"');
        expect(updater).toContain('t("version.installFailed"');
    });

    it("wires changelog / version modal to APP_VERSION", () => {
        const changelog = read("src/features/canvas/pages/changelog/index.tsx");
        expect(changelog).toContain("APP_VERSION");
        expect(changelog).toContain("useVersionCheck");

        const modal = read("src/features/canvas/components/layout/version-release-modal.tsx");
        expect(modal).toContain("APP_VERSION");
        expect(modal).toContain("useVersionCheck");
        expect(modal).toMatch(/\/changelog/);
    });
});
