import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { parseChangelog } from "@canvas/lib/release";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("version contract", () => {
    it("keeps package / tauri / cargo / UI VERSION identical", () => {
        const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
        const tauriConf = JSON.parse(fs.readFileSync(path.join(root, "src-tauri/tauri.conf.json"), "utf8"));
        const cargoToml = fs.readFileSync(path.join(root, "src-tauri/Cargo.toml"), "utf8");
        const uiVersion = fs.readFileSync(path.join(root, "src/features/canvas/VERSION"), "utf8").trim().replace(/^v/, "");
        const cargo = cargoToml.match(/^version\s*=\s*"([^"]+)"/m)?.[1];
        expect(packageJson.version).toBe(tauriConf.version);
        expect(packageJson.version).toBe(cargo);
        expect(packageJson.version).toBe(uiVersion);
    });

    it("parses the shipped changelog into release notes", () => {
        const changelog = fs.readFileSync(path.join(root, "src/features/canvas/CHANGELOG.md"), "utf8");
        const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
        expect(changelog).toMatch(/^## Unreleased\s*$/m);
        expect(changelog).toMatch(new RegExp(`^## v${packageJson.version.replace(/\./g, "\\.")}\\s+-`, "m"));

        const releases = parseChangelog(changelog);
        expect(releases.length).toBeGreaterThan(0);
        const current = releases.find((item) => item.version === `v${packageJson.version}`);
        expect(current).toBeTruthy();
        expect(current?.items.length).toBeGreaterThan(0);
        expect(fs.readFileSync(path.join(root, "src/features/canvas/VERSION"), "utf8").trim()).toBe(
            `v${packageJson.version}`,
        );
    });
});
