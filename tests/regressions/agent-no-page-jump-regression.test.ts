import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(rel: string) {
    return fs.readFileSync(path.join(root, rel), "utf8");
}

describe("regression: agent tools do not switch pages", () => {
    it("keeps workbench generate tools on the current route", () => {
        const siteTools = read("src/features/canvas/lib/agent/agent-site-tools.ts");
        expect(siteTools).not.toContain('navigate("/image")');
        expect(siteTools).not.toContain('navigate("/video")');
        expect(siteTools).not.toContain("navigated:");

        const localAgent = read("src/features/canvas/components/agent/local-agent-panel.tsx");
        expect(localAgent).toContain('payload.name === "site_navigate"');
        expect(localAgent).toContain("navigationDisabled");
        expect(localAgent).not.toMatch(/site_navigate[\s\S]{0,180}navigate\(path\)/);

        const layout = read("src/features/canvas/layouts/user-layout.tsx");
        expect(layout).toContain("WorkbenchAgentHost");
    });
});
