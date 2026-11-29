import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

test("test infrastructure folders and configs exist", () => {
    for (const rel of [
        "vitest.config.ts",
        "src/test/vitest.setup.ts",
        "tests/integration",
        "tests/regressions",
        "docs/TESTING.md",
        "docs/RELEASE.md",
        "SECURITY.md",
        ".bun-version",
        "deny.toml",
        "rustfmt.toml",
        "clippy.toml",
        ".github/workflows/ci.yml",
        ".github/workflows/release.yml",
        ".github/dependabot.yml",
        ".github/CODEOWNERS",
        ".github/pull_request_template.md",
        ".github/ISSUE_TEMPLATE/bug_report.yml",
        ".github/ISSUE_TEMPLATE/feature_request.yml",
    ]) {
        assert.ok(fs.existsSync(path.join(root, rel)), `missing ${rel}`);
    }
    assert.equal(fs.existsSync(path.join(root, "tests-e2e")), false);
    assert.equal(fs.existsSync(path.join(root, "playwright.config.ts")), false);
});

test("package scripts expose unit/integration/regression/rust gates", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    for (const key of [
        "test",
        "test:unit",
        "test:integration",
        "test:regression",
        "test:scripts",
        "test:coverage",
        "test:rust",
        "build",
        "check",
        "ci",
        "skills:sync:check",
    ]) {
        assert.equal(typeof pkg.scripts[key], "string", `missing script ${key}`);
    }
    assert.equal(pkg.scripts["test:e2e"], undefined);
});

test("ci.yml covers check + build + coverage + rust fmt/clippy/test without e2e", () => {
    const ci = fs.readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8");
    assert.match(ci, /^jobs:/m);
    assert.match(ci, /^\s+check:/m);
    assert.match(ci, /^\s+rust:/m);
    assert.match(ci, /bun install --frozen-lockfile/);
    assert.match(ci, /bun run typecheck/);
    assert.match(ci, /bun run lint/);
    assert.match(ci, /bun run test\b/);
    assert.match(ci, /bun run test:coverage/);
    assert.match(ci, /bun run test:scripts/);
    assert.match(ci, /bun run build/);
    assert.match(ci, /bun run skills:sync:check/);
    assert.match(ci, /dist\/index\.html/);
    assert.match(ci, /cargo fmt/);
    assert.match(ci, /cargo clippy/);
    assert.match(ci, /cargo test --manifest-path src-tauri\/Cargo\.toml/);
    assert.match(ci, /cargo test --manifest-path crates\/tomato-library\/Cargo\.toml/);
    assert.match(ci, /cargo-deny-action/);
    assert.match(ci, /\.bun-version/);
    assert.doesNotMatch(ci, /playwright|test:e2e|tests-e2e/);
});

test("release.yml runs preflight gate and shared releaseId", () => {
    const release = fs.readFileSync(path.join(root, ".github/workflows/release.yml"), "utf8");
    assert.match(release, /^\s+preflight:/m);
    assert.match(release, /^\s+create-release:/m);
    assert.match(release, /^\s+publish:/m);
    assert.match(release, /^\s+verify:/m);
    assert.match(release, /needs: preflight/);
    assert.match(release, /bun run check/);
    assert.match(release, /bun run test:coverage/);
    assert.match(release, /bun run skills:sync:check/);
    assert.match(release, /bun run build/);
    assert.match(release, /releaseId:/);
    assert.match(release, /github\.ref_name/);
    assert.match(release, /must match tauri\.conf\.json version/);
    assert.doesNotMatch(release, /playwright|test:e2e|tests-e2e/);
});
