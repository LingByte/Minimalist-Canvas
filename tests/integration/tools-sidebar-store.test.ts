import { beforeEach, describe, expect, it } from "vitest";

import {
    TOOLS_SIDEBAR_COLLAPSED_WIDTH,
    TOOLS_SIDEBAR_WIDTH_DEFAULT,
    TOOLS_SIDEBAR_WIDTH_MAX,
    TOOLS_SIDEBAR_WIDTH_MIN,
    useToolsSidebarStore,
} from "@canvas/stores/use-tools-sidebar-store";

describe("integration: tools sidebar store", () => {
    beforeEach(() => {
        useToolsSidebarStore.setState({
            collapsed: false,
            width: TOOLS_SIDEBAR_WIDTH_DEFAULT,
        });
    });

    it("clamps width and expands when resizing", () => {
        const store = useToolsSidebarStore.getState();
        store.setWidth(10);
        expect(useToolsSidebarStore.getState().width).toBe(TOOLS_SIDEBAR_WIDTH_MIN);
        store.setWidth(999);
        expect(useToolsSidebarStore.getState().width).toBe(TOOLS_SIDEBAR_WIDTH_MAX);
        store.setCollapsed(true);
        store.setWidth(220);
        expect(useToolsSidebarStore.getState().collapsed).toBe(false);
        expect(useToolsSidebarStore.getState().width).toBe(220);
        expect(TOOLS_SIDEBAR_COLLAPSED_WIDTH).toBe(56);
    });

    it("toggles collapsed chrome", () => {
        useToolsSidebarStore.getState().toggleCollapsed();
        expect(useToolsSidebarStore.getState().collapsed).toBe(true);
        useToolsSidebarStore.getState().toggleCollapsed();
        expect(useToolsSidebarStore.getState().collapsed).toBe(false);
    });
});
