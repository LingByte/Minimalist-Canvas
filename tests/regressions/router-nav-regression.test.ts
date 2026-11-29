import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { navigationTools } from "@canvas/constant/navigation-tools";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

describe("regression: router ↔ navigation tools", () => {
    it("registers a route for every nav slug (plus video matchSlug)", () => {
        const router = fs.readFileSync(path.join(root, "src/features/canvas/router.tsx"), "utf8");
        const routePaths = [...router.matchAll(/path:\s*"([^"]+)"/g)].map((m) => m[1]);

        for (const tool of navigationTools) {
            expect(routePaths, `missing route for nav slug ${tool.slug}`).toContain(tool.slug);
            for (const match of tool.matchSlugs ?? []) {
                if (match === tool.slug) continue;
                expect(routePaths, `missing matchSlug route ${match} for ${tool.slug}`).toContain(match);
            }
        }
    });

    it("keeps studio chrome routes used by the tools sidebar", () => {
        const router = fs.readFileSync(path.join(root, "src/features/canvas/router.tsx"), "utf8");
        for (const pathName of ["config", "generation-logs", "changelog", "video", "ops"]) {
            expect(router).toContain(`path: "${pathName}"`);
        }
        expect(router).toContain('<Navigate to="/canvas" replace />');
    });
});
