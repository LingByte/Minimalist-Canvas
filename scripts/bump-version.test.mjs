import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = fs.readFileSync(path.join(root, "scripts/bump-version.mjs"), "utf8");

test("bump-version syncs package, tauri, cargo lock, and UI VERSION", () => {
    assert.match(script, /package\.json/);
    assert.match(script, /tauri\.conf\.json/);
    assert.match(script, /Cargo\.toml/);
    assert.match(script, /Cargo\.lock/);
    assert.match(script, /VERSION/);
    assert.match(script, /src\/features\/canvas\/VERSION/);
    assert.match(script, /--dry-run/);
});

test("bump-version --dry-run leaves files unchanged", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mc-bump-"));
    try {
        for (const rel of [
            "package.json",
            "src-tauri/tauri.conf.json",
            "src-tauri/Cargo.toml",
            "src-tauri/Cargo.lock",
            "src/features/canvas/VERSION",
            "scripts/bump-version.mjs",
        ]) {
            const dest = path.join(tmp, rel);
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.copyFileSync(path.join(root, rel), dest);
        }
        const before = Object.fromEntries(
            ["package.json", "src-tauri/tauri.conf.json", "src-tauri/Cargo.toml", "src-tauri/Cargo.lock", "src/features/canvas/VERSION"].map(
                (rel) => [rel, fs.readFileSync(path.join(tmp, rel), "utf8")],
            ),
        );
        execFileSync(process.execPath, ["scripts/bump-version.mjs", "9.9.9", "--dry-run"], {
            cwd: tmp,
            stdio: "pipe",
        });
        for (const [rel, contents] of Object.entries(before)) {
            assert.equal(fs.readFileSync(path.join(tmp, rel), "utf8"), contents, rel);
        }
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});
