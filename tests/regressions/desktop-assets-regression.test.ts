import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(rel: string) {
    return fs.readFileSync(path.join(root, rel), "utf8");
}

describe("regression: desktop assets + capabilities", () => {
    it("ships public logo referenced by DEFAULT_LOGO", () => {
        const logo = path.join(root, "public/logo.png");
        expect(fs.existsSync(logo)).toBe(true);
        expect(fs.statSync(logo).size).toBeGreaterThan(0);
        expect(read("src/lib/constants.ts")).toContain("DEFAULT_LOGO = '/logo.png'");
    });

    it("keeps required Tauri capability permissions", () => {
        const caps = JSON.parse(read("src-tauri/capabilities/default.json"));
        const flat = caps.permissions.map((item: string | { identifier: string }) =>
            typeof item === "string" ? item : item.identifier,
        );
        for (const permission of [
            "core:default",
            "dialog:allow-open",
            "dialog:allow-save",
            "http:default",
            "fs:allow-read-file",
            "fs:allow-write-file",
            "updater:default",
            "process:default",
            "clipboard-manager:allow-read-image",
            "opener:default",
        ]) {
            expect(flat, `missing capability ${permission}`).toContain(permission);
        }
    });

    it("keeps updater endpoint + bundle targets for release assets", () => {
        const tauri = JSON.parse(read("src-tauri/tauri.conf.json"));
        expect(tauri.bundle.createUpdaterArtifacts).toBe(true);
        expect(tauri.bundle.targets).toEqual(expect.arrayContaining(["dmg", "app", "nsis"]));
        expect(tauri.plugins.updater.endpoints).toEqual([
            "https://github.com/LingByte/Minimalist-Canvas/releases/latest/download/latest.json",
        ]);
        expect(tauri.build.beforeBuildCommand).toBe("bun run build");
        expect(tauri.build.frontendDist).toBe("../dist");
        for (const rel of tauri.bundle.icon as string[]) {
            expect(fs.existsSync(path.join(root, "src-tauri", rel)), rel).toBe(true);
        }
        expect(fs.existsSync(path.join(root, "src-tauri/Cargo.lock"))).toBe(true);
        expect(fs.existsSync(path.join(root, "crates/tomato-library/Cargo.lock"))).toBe(true);
    });

    it("keeps bundled skills manifest present for offline packs", () => {
        const manifestPath = path.join(root, "skills/bundled/manifest.json");
        expect(fs.existsSync(manifestPath)).toBe(true);
        const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
            count?: number;
            skills?: unknown[];
        };
        expect((manifest.skills ?? []).length).toBeGreaterThan(0);
        expect(manifest.count).toBeGreaterThan(0);
    });

    it("ships novel-adaptation skill scripts and examples", () => {
        for (const [name, script] of [
            ["character-refs", "scripts/character-refs.mjs"],
            ["novel-outline", "scripts/novel-outline.mjs"],
            ["novel-art", "scripts/novel-art.mjs"],
            ["novel-characters", "scripts/novel-characters.mjs"],
            ["novel-script", "scripts/novel-script.mjs"],
            ["novel-staging", "scripts/novel-staging.mjs"],
            ["novel-storyboard", "scripts/novel-storyboard.mjs"],
        ] as const) {
            expect(fs.existsSync(path.join(root, "skills/bundled", name, script)), `${name}/${script}`).toBe(true);
            expect(fs.existsSync(path.join(root, "skills/bundled", name, "examples")), `${name}/examples`).toBe(true);
        }
    });
});
