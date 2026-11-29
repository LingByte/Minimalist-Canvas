import { describe, expect, it } from "vitest";

import { createZip, readZip } from "@canvas/lib/zip";
import type { CanvasExportFile } from "@canvas/types/canvas-export";

/**
 * Integration: export package shape used by canvas library import / drag-drop.
 */
describe("integration: canvas zip package", () => {
    it("can pack and read a minimal projects.json export", async () => {
        const payload: CanvasExportFile = {
            app: "minimalist-canvas",
            version: 3,
            exportedAt: new Date().toISOString(),
            projects: [],
        };
        const zip = await createZip([{ name: "projects.json", data: JSON.stringify(payload) }]);
        const entries = await readZip(zip);
        const raw = await entries.get("projects.json")?.text();
        expect(raw).toBeTruthy();
        const parsed = JSON.parse(raw!) as CanvasExportFile;
        expect(parsed.app).toBe("minimalist-canvas");
        expect(parsed.version).toBe(3);
        expect(parsed.projects).toEqual([]);
    });
});
