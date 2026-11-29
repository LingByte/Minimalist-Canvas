import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { CONFIG_ONBOARDING_STORAGE_KEY } from "@canvas/stores/use-config-onboarding-store";
import { STORAGE_ROOT_KEY } from "@canvas/services/fs-store";
import { CANVAS_BASENAME, CANVAS_ROOT_ID } from "@canvas/integration/constants";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(rel: string) {
    return fs.readFileSync(path.join(root, rel), "utf8");
}

describe("regression: storage + mount naming", () => {
    it("keeps canonical minimalist-canvas storage keys", () => {
        expect(CONFIG_ONBOARDING_STORAGE_KEY).toBe("minimalist-canvas:config-onboarding-v1");
        expect(STORAGE_ROOT_KEY).toBe("minimalist-canvas:storage-root");

        const keys = [
            ["src/features/canvas/pages/home/aeris-landing.tsx", "minimalist-canvas:home-intro-seen-v1"],
            ["src/features/canvas/stores/use-watermark-store.ts", "minimalist-canvas:image-watermark-v3"],
            ["src/features/canvas/stores/use-config-store.ts", "minimalist-canvas:ai_config_store"],
            ["src/features/canvas/stores/use-tools-sidebar-store.ts", "minimalist-canvas:tools_sidebar_store"],
            ["src/features/canvas/i18n/index.ts", "minimalist-canvas:locale"],
            ["src/features/canvas/stores/use-asset-store.ts", "minimalist-canvas:asset_store"],
            ["src/features/canvas/stores/use-prompt-source-store.ts", "minimalist-canvas:prompt_source_store"],
            ["src/features/canvas/stores/use-theme-store.ts", "minimalist-canvas:theme_store"],
            ["src/features/canvas/stores/canvas/use-canvas-store.ts", "minimalist-canvas:canvas_store"],
        ] as const;

        for (const [file, key] of keys) {
            expect(read(file)).toContain(key);
        }

        const fsStore = read("src/features/canvas/services/fs-store.ts");
        expect(fsStore).toContain("minimalist-canvas:ai_config_store");
        expect(fsStore).toContain("minimalist-canvas:theme_store");
        expect(fsStore).toContain("system-config-storage");
        expect(fsStore).toContain('const MIGRATION_FLAG = ".idb-migrated"');
        expect(fsStore).toContain("async function migrateLegacyData");
        expect(fsStore).toContain("async function seedStorageRootPointer");
        expect(fsStore).toContain("export function ensureStorageReady");
        expect(fsStore).toContain("LEGACY_LOCALSTORAGE_KEYS");
    });

    it("mounts the feature under /canvas with a stable root id", () => {
        expect(CANVAS_BASENAME).toBe("/canvas");
        expect(CANVAS_ROOT_ID).toBe("minimalist-canvas-root");
    });
});
