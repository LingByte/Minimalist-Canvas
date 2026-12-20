import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

test("skills sync script supports --check", () => {
    const script = fs.readFileSync(path.join(root, "scripts/sync-bundled-skills.mjs"), "utf8");
    assert.match(script, /--check/);
    assert.match(script, /function checkBundled/);
});

test("skills:sync --check passes against committed bundled skills", () => {
    const out = execFileSync("bun", ["scripts/sync-bundled-skills.mjs", "--check"], {
        cwd: root,
        encoding: "utf8",
        // On Windows an npm-installed Bun is a bun.cmd shim that spawnSync cannot
        // resolve without a shell (ENOENT); the official bun.exe resolves either way.
        shell: process.platform === "win32",
    });
    assert.match(out, /skills:sync --check ok/);
});
