import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(rel: string) {
    return fs.readFileSync(path.join(root, rel), "utf8");
}

describe("regression: canvas feature path", () => {
    it("aliases @canvas to src/features/canvas across build tooling", () => {
        for (const file of ["rsbuild.config.ts", "tsconfig.json", "vitest.config.ts"]) {
            const src = read(file);
            expect(src).toContain("src/features/canvas");
            expect(src).not.toContain("src/features/infinite-canvas");
        }
        expect(fs.existsSync(path.join(root, "src/features/canvas"))).toBe(true);
        expect(fs.existsSync(path.join(root, "src/features/infinite-canvas"))).toBe(false);
    });

    it("exports canvas packages as minimalist-canvas v3", () => {
        expect(read("src/features/canvas/types/canvas-export.ts")).toContain('app: "minimalist-canvas"');
        expect(read("src/features/canvas/types/canvas-export.ts")).toContain("version: 3");
        expect(read("src/features/canvas/lib/canvas/canvas-export.ts")).toContain(
            'app: "minimalist-canvas", version: 3',
        );
    });
});
