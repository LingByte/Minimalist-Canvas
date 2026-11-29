import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
    REPO,
    STABLE_ASSETS,
    releaseDownloadUrl,
    tagFromVersion,
    versionFromTag,
    versionsAligned,
} from "./release-assets.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

test("stable asset names match the release verify contract", () => {
    assert.deepEqual(STABLE_ASSETS, [
        "Minimalist-Canvas-macOS.dmg",
        "Minimalist-Canvas-Windows-x64.exe",
        "latest.json",
    ]);
    assert.equal(REPO, "LingByte/Minimalist-Canvas");
});

test("tag and download URL helpers", () => {
    assert.equal(versionFromTag("v0.1.16"), "0.1.16");
    assert.equal(tagFromVersion("0.1.16"), "v0.1.16");
    assert.equal(tagFromVersion("v0.1.16"), "v0.1.16");
    assert.equal(
        releaseDownloadUrl("Minimalist-Canvas-macOS.dmg"),
        "https://github.com/LingByte/Minimalist-Canvas/releases/latest/download/Minimalist-Canvas-macOS.dmg",
    );
    assert.equal(
        releaseDownloadUrl("Minimalist-Canvas-Windows-x64.exe", "v0.1.16"),
        "https://github.com/LingByte/Minimalist-Canvas/releases/download/v0.1.16/Minimalist-Canvas-Windows-x64.exe",
    );
});

test("workflow verify step still checks every stable asset", () => {
    const workflow = fs.readFileSync(path.join(root, ".github/workflows/release.yml"), "utf8");
    for (const asset of STABLE_ASSETS) {
        assert.match(workflow, new RegExp(asset.replace(/\./g, "\\.")));
    }
    assert.match(workflow, /releaseId:/);
    assert.match(workflow, /create-release/);
    assert.match(workflow, /preflight:/);
    assert.match(workflow, /bun run build/);
});

test("ci workflow builds frontend and skips e2e", () => {
    const ci = fs.readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8");
    assert.match(ci, /bun install --frozen-lockfile/);
    assert.match(ci, /bun run build/);
    assert.match(ci, /bun run test:coverage/);
    assert.doesNotMatch(ci, /playwright|test:e2e|tests-e2e/);
});

test("package / tauri / cargo / UI VERSION stay aligned", () => {
    const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    const tauriConf = JSON.parse(fs.readFileSync(path.join(root, "src-tauri/tauri.conf.json"), "utf8"));
    const cargoToml = fs.readFileSync(path.join(root, "src-tauri/Cargo.toml"), "utf8");
    const uiVersion = fs.readFileSync(path.join(root, "src/features/canvas/VERSION"), "utf8").trim();
    const aligned = versionsAligned({ packageJson, tauriConf, cargoToml, uiVersion });
    assert.equal(aligned.ok, true, JSON.stringify(aligned));
});
