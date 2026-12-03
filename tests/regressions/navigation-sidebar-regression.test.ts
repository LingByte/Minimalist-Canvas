import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
    groupedNavigationTools,
    navigationGroups,
    navigationToolHref,
    navigationTools,
} from "@canvas/constant/navigation-tools";
import {
    TOOLS_SIDEBAR_COLLAPSED_WIDTH,
    TOOLS_SIDEBAR_WIDTH_DEFAULT,
    TOOLS_SIDEBAR_WIDTH_MAX,
    TOOLS_SIDEBAR_WIDTH_MIN,
} from "@canvas/stores/use-tools-sidebar-store";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(rel: string) {
    return fs.readFileSync(path.join(root, rel), "utf8");
}

describe("regression: navigation + tools sidebar", () => {
    it("keeps the shipped tool rail order and groups", () => {
        expect([...navigationGroups]).toEqual(["create", "library", "system"]);
        expect(navigationTools.map((tool) => tool.slug)).toEqual([
            "canvas",
            "image",
            "prompts",
            "assets",
            "skills",
            "scripts",
            "production",
            "usage",
            "novels",
            "storage",
        ]);
        const image = navigationTools.find((tool) => tool.slug === "image");
        expect(image?.matchSlugs).toEqual(["image", "video"]);
        expect(navigationTools.find((tool) => tool.slug === "novels")?.requiresDesktop).toBe(true);
        expect(navigationTools.find((tool) => tool.slug === "storage")?.requiresStorage).toBe(true);
        expect(navigationToolHref("canvas")).toBe("/canvas");
        expect(groupedNavigationTools({ desktop: true, storageReady: true }).map((g) => g.id)).toEqual([
            "create",
            "library",
            "system",
        ]);
    });

    it("persists sidebar width under a stable key", () => {
        expect(TOOLS_SIDEBAR_WIDTH_MIN).toBe(168);
        expect(TOOLS_SIDEBAR_WIDTH_MAX).toBe(320);
        expect(TOOLS_SIDEBAR_WIDTH_DEFAULT).toBe(200);
        expect(TOOLS_SIDEBAR_COLLAPSED_WIDTH).toBe(56);
        expect(read("src/features/canvas/stores/use-tools-sidebar-store.ts")).toContain(
            'name: "minimalist-canvas:tools_sidebar_store"',
        );
    });

    it("shows tools sidebar on studio paths and brand on the rail", () => {
        const layout = read("src/features/canvas/layouts/user-layout.tsx");
        expect(layout).toContain("isCanvasToolsPath");
        expect(layout).toContain('slug === "video" || slug === "generation-logs" || slug === "config"');
        expect(layout).toContain("/^\\/canvas\\/[^/]+/");
        expect(layout).toContain("<CanvasToolsSidebar />");

        const sidebar = read("src/features/canvas/components/layout/canvas-tools-sidebar.tsx");
        expect(sidebar).toContain("groupedNavigationTools");
        expect(sidebar).toContain('t("home.productName")');
        expect(sidebar).toContain('data-tour="config-settings-button"');

        const zh = read("src/features/canvas/i18n/locales/zh-CN.ts");
        expect(zh).toContain('create: "创作"');
        expect(zh).toContain('library: "素材与技能"');
        expect(zh).toContain('system: "系统"');
    });
});
