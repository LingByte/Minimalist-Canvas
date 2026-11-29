import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(rel: string) {
    return fs.readFileSync(path.join(root, rel), "utf8");
}

describe("regression: release pipeline wiring", () => {
    it("bump-version writes package / tauri / cargo / VERSION", () => {
        const bump = read("scripts/bump-version.mjs");
        expect(bump).toContain("package.json");
        expect(bump).toContain("src-tauri/tauri.conf.json");
        expect(bump).toContain("src-tauri/Cargo.toml");
        expect(bump).toContain("src/features/canvas/VERSION");
        expect(bump).toMatch(/v\$\{target\}/);
    });

    it("rsbuild injects VERSION + CHANGELOG into the UI build", () => {
        const rsbuild = read("rsbuild.config.ts");
        expect(rsbuild).toContain("./src/features/canvas/VERSION");
        expect(rsbuild).toContain("./src/features/canvas/CHANGELOG.md");
        expect(rsbuild).toContain("__APP_VERSION__");
        expect(rsbuild).toContain("__APP_RELEASES__");
        expect(rsbuild).toContain("parseChangelog");
        expect(read("src/features/canvas/constant/env.ts")).toContain("APP_VERSION = __APP_VERSION__");
    });

    it("release workflow publishes shared releaseId + stable asset names", () => {
        const workflow = read(".github/workflows/release.yml");
        expect(workflow).toContain("create-release:");
        expect(workflow).toContain("release_id");
        expect(workflow).toContain("releaseId: ${{ needs.create-release.outputs.release_id }}");
        expect(workflow).toContain("tagName: v__VERSION__");
        expect(workflow).toContain("Minimalist-Canvas-macOS.dmg");
        expect(workflow).toContain("Minimalist-Canvas-Windows-x64.exe");
        expect(workflow).toContain("latest.json");
    });

    it("ci + release preflight gate build, coverage, and rust lint", () => {
        const ci = read(".github/workflows/ci.yml");
        expect(ci).toContain("bun run build");
        expect(ci).toContain("bun run test:coverage");
        expect(ci).toContain("cargo fmt");
        expect(ci).toContain("cargo clippy");
        expect(ci).toContain(".bun-version");

        const release = read(".github/workflows/release.yml");
        expect(release).toContain("preflight:");
        expect(release).toContain("bun run check");
        expect(release).toContain("bun run build");
        expect(release).toContain("github.ref_name");
        expect(release).toContain("must match tauri.conf.json version");
    });
});
