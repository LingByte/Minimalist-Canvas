import { describe, expect, it } from "vitest";

import {
    groupedNavigationTools,
    isNavigationToolVisible,
    navigationToolActive,
    navigationTools,
} from "./navigation-tools";

describe("navigation-tools", () => {
    it("hides storage and desktop-only entries until ready", () => {
        const storage = navigationTools.find((tool) => tool.slug === "storage")!;
        const novels = navigationTools.find((tool) => tool.slug === "novels")!;
        expect(isNavigationToolVisible(storage, {})).toBe(false);
        expect(isNavigationToolVisible(storage, { storageReady: true })).toBe(true);
        expect(isNavigationToolVisible(novels, {})).toBe(false);
        expect(isNavigationToolVisible(novels, { desktop: true })).toBe(true);
    });

    it("groups visible tools and matches image/video under generate", () => {
        const groups = groupedNavigationTools({ storageReady: true, desktop: true });
        expect(groups.map((group) => group.id)).toEqual(["create", "library", "system"]);
        expect(navigationToolActive("image", "video")).toBe(true);
        expect(navigationToolActive("canvas", "canvas")).toBe(true);
        expect(navigationToolActive("canvas", "image")).toBe(false);
    });
});
