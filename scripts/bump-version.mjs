import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const target = args.find((arg) => !arg.startsWith("-"));

if (!target) {
    console.error("usage: node scripts/bump-version.mjs <version> [--dry-run]");
    process.exit(1);
}

function read(rel) {
    return fs.readFileSync(path.join(root, rel), "utf8");
}

function write(rel, contents) {
    if (dryRun) {
        console.log(`[dry-run] ${rel}`);
        return;
    }
    fs.writeFileSync(path.join(root, rel), contents);
}

const source = JSON.parse(read("package.json")).version;
const srcEsc = source.replace(/\./g, "\\.");

for (const rel of ["package.json", "src-tauri/tauri.conf.json"]) {
    const json = JSON.parse(read(rel));
    json.version = target;
    write(rel, `${JSON.stringify(json, null, 2)}\n`);
    console.log(rel, "->", json.version);
}

const toml = read("src-tauri/Cargo.toml").replace(
    new RegExp(`^version = "${srcEsc}"`, "m"),
    `version = "${target}"`,
);
write("src-tauri/Cargo.toml", toml);

const lock = read("src-tauri/Cargo.lock").replace(
    new RegExp(`(name = "minimalist-canvas"\\r?\\nversion = ")${srcEsc}`),
    `$1${target}`,
);
write("src-tauri/Cargo.lock", lock);

write("src/features/canvas/VERSION", `v${target}\n`);
console.log("src/features/canvas/VERSION", "->", `v${target}`);
console.log(dryRun ? "dry-run ok" : "done", source, "->", target);
