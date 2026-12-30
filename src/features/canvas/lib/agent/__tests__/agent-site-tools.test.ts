import { describe, expect, it } from "vitest";

import { runSiteTool } from "../agent-site-tools";
import { useConfigStore } from "@canvas/stores/use-config-store";
import { useWorkbenchAgentStore } from "@canvas/stores/use-workbench-agent-store";

describe("workbench site tools", () => {
    it("updates image studio config without navigating or starting a run", async () => {
        useWorkbenchAgentStore.setState({ imageCommand: null, tasks: [] });
        const result = (await runSiteTool("workbench_image_generate", {
            model: "default::GPT-image-2.5-flare",
            size: "16:9",
            run: false,
        })) as { ok: boolean; run: boolean; note: string; navigated?: string };

        expect(result.ok).toBe(true);
        expect(result.run).toBe(false);
        expect(result.navigated).toBeUndefined();
        expect(result.note).not.toMatch(/跳转|Opened/);
        expect(useConfigStore.getState().config.imageModel).toBe("default::GPT-image-2.5-flare");
        expect(useWorkbenchAgentStore.getState().imageCommand?.run).toBe(false);
    });
});
