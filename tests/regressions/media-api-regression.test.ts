import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(rel: string) {
    return fs.readFileSync(path.join(root, rel), "utf8");
}

describe("regression: desktop media API contract", () => {
    it("binds localhost:17373 with /health in Rust and Integrate UI", () => {
        const rust = read("src-tauri/src/media_api.rs");
        expect(rust).toContain("const DEFAULT_PORT: u16 = 17373");
        expect(rust).toContain('.route("/health", get(health))');
        expect(rust).toContain('127.0.0.1');

        const integrate = read("src/features/canvas/pages/integrate/index.tsx");
        expect(integrate).toContain('DEFAULT_MEDIA_API = "http://127.0.0.1:17373"');
        expect(integrate).toContain("${mediaApi}/health");
    });

    it("documents the same port in installable media skills", () => {
        const skill = read("skills/minimalist-canvas-media/SKILL.md");
        expect(skill).toContain("17373");
        expect(skill).toMatch(/\/health/);
    });
});
