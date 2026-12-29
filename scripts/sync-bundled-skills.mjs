#!/usr/bin/env bun
/**
 * Sync vendored screenwriting skill repos into skills/bundled/ for in-app shipping.
 *
 * Prerequisites: clones under skills/_vendor/ (see skills/README.md).
 * Copies SKILL.md + references/ + scripts/ + examples/ + assets/ (+ templates/ as references/templates/).
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, cpSync, existsSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const vendorDir = join(root, "skills/_vendor");
const outDir = join(root, "skills/bundled");
const TEXT_RE = /\.(md|txt|json|ya?ml|toml|csv|tsv)$/i;
const SCRIPT_RE = /\.(mjs|js|cjs|ts|py|sh|md|txt|json)$/i;
const ASSET_RE = /\.(webp|png|jpe?g|gif|svg)$/i;
const EXAMPLE_RE = /\.(md|txt|json)$/i;
/** Packs removed from the shipped library. */
const EXCLUDED_BUNDLED_SKILLS = new Set([
    "chekhov-dramaturgy",
    "ozu-screenplay-style",
    "succession-series-writing",
    "screenwriting-master",
    "script-generation",
    "story-to-script",
    "write-screenplay",
]);
/** Local packs that must survive a rebuild from upstream. */
const PRESERVED_LOCAL_SKILLS = new Set(["short-drama-overseas-assets"]);

function ensureVendor() {
    if (!existsSync(vendorDir)) mkdirSync(vendorDir, { recursive: true });
    const repos = [
        ["https://github.com/eternityspring/shuohao-skills.git", "shuohao-skills"],
        ["https://github.com/zenstory-ai/drama-skills.git", "drama-skills"],
        ["https://github.com/jtydhr88/screenwriting-skills.git", "screenwriting-skills"],
    ];
    for (const [url, name] of repos) {
        const dest = join(vendorDir, name);
        if (existsSync(join(dest, ".git"))) {
            console.log(`pull ${name}`);
            try {
                execSync("git pull --ff-only", { cwd: dest, stdio: "inherit" });
            } catch {
                console.warn(`warn: pull failed for ${name}`);
            }
        } else {
            console.log(`clone ${name}`);
            execSync(`git clone --depth 1 ${url} ${JSON.stringify(dest)}`, { stdio: "inherit" });
        }
    }
}

function findSkillDirs(base) {
    const results = [];
    const walk = (dir) => {
        let entries;
        try {
            entries = readdirSync(dir, { withFileTypes: true });
        } catch {
            return;
        }
        for (const entry of entries) {
            if (entry.name === ".git" || entry.name === "node_modules" || entry.name === "maintainers") continue;
            const full = join(dir, entry.name);
            if (!entry.isDirectory()) continue;
            if (existsSync(join(full, "SKILL.md"))) results.push(full);
            else walk(full);
        }
    };
    walk(base);
    return results;
}

function normalizeName(value) {
    return value
        .trim()
        .toLowerCase()
        .replace(/[_\s]+/g, "-")
        .replace(/[^a-z0-9-]/g, "")
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, "");
}

function parseFrontmatterName(skillMdPath, fallback) {
    const raw = readFileSync(skillMdPath, "utf8");
    const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!match) return normalizeName(fallback);
    const nameLine = match[1].split(/\r?\n/).find((line) => line.startsWith("name:"));
    if (!nameLine) return normalizeName(fallback);
    return normalizeName(nameLine.slice(5).trim().replace(/^["']|["']$/g, "")) || normalizeName(fallback);
}

function copySkill(srcDir, destDir) {
    mkdirSync(destDir, { recursive: true });
    cpSync(join(srcDir, "SKILL.md"), join(destDir, "SKILL.md"));
    const refSrc = join(srcDir, "references");
    if (existsSync(refSrc)) {
        const copyTextTree = (from, to) => {
            for (const entry of readdirSync(from, { withFileTypes: true })) {
                const a = join(from, entry.name);
                const b = join(to, entry.name);
                if (entry.isDirectory()) {
                    mkdirSync(b, { recursive: true });
                    copyTextTree(a, b);
                } else if (TEXT_RE.test(entry.name)) {
                    mkdirSync(dirname(b), { recursive: true });
                    cpSync(a, b);
                }
            }
        };
        mkdirSync(join(destDir, "references"), { recursive: true });
        copyTextTree(refSrc, join(destDir, "references"));
    }
    const tplSrc = join(srcDir, "templates");
    if (existsSync(tplSrc)) {
        const destTpl = join(destDir, "references", "templates");
        mkdirSync(destTpl, { recursive: true });
        const walk = (from, to) => {
            for (const entry of readdirSync(from, { withFileTypes: true })) {
                const a = join(from, entry.name);
                const b = join(to, entry.name);
                if (entry.isDirectory()) {
                    mkdirSync(b, { recursive: true });
                    walk(a, b);
                } else if (TEXT_RE.test(entry.name)) {
                    mkdirSync(dirname(b), { recursive: true });
                    cpSync(a, b);
                }
            }
        };
        walk(tplSrc, destTpl);
    }
    copyNamedTree(join(srcDir, "scripts"), join(destDir, "scripts"), SCRIPT_RE);
    copyNamedTree(join(srcDir, "examples"), join(destDir, "examples"), EXAMPLE_RE);
    copyNamedTree(join(srcDir, "assets"), join(destDir, "assets"), ASSET_RE);
}

function copyNamedTree(fromDir, toDir, allowRe) {
    if (!existsSync(fromDir)) return;
    mkdirSync(toDir, { recursive: true });
    const walk = (from, to) => {
        for (const entry of readdirSync(from, { withFileTypes: true })) {
            const a = join(from, entry.name);
            const b = join(to, entry.name);
            if (entry.isDirectory()) {
                mkdirSync(b, { recursive: true });
                walk(a, b);
            } else if (allowRe.test(entry.name)) {
                mkdirSync(dirname(b), { recursive: true });
                cpSync(a, b);
            }
        }
    };
    walk(fromDir, toDir);
}

function extractShanyin() {
    const shanyinDir = join(vendorDir, "shanyin-screenwriting-master");
    if (!existsSync(shanyinDir)) return null;
    const skillZip = readdirSync(shanyinDir).find((name) => name.endsWith(".skill"));
    if (!skillZip) return null;
    const zipPath = join(vendorDir, "shanyin-screenwriting-master", skillZip);
    const tmp = join(vendorDir, "_shanyin_extract");
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(tmp, { recursive: true });
    execSync(`unzip -qo ${JSON.stringify(zipPath)} -d ${JSON.stringify(tmp)}`);
    const skillMd = [...walkFiles(tmp)].find((p) => p.endsWith("/SKILL.md") || p.endsWith("\\SKILL.md") || p.split("/").pop() === "SKILL.md");
    if (!skillMd) return null;
    return dirname(skillMd);
}

function* walkFiles(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) yield* walkFiles(full);
        else yield full;
    }
}

function checkBundled() {
    const manifestPath = join(outDir, "manifest.json");
    if (!existsSync(manifestPath)) {
        console.error("Missing skills/bundled/manifest.json");
        process.exit(1);
    }
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const skillDirs = readdirSync(outDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && existsSync(join(outDir, entry.name, "SKILL.md")))
        .map((entry) => entry.name)
        .sort();
    const listed = (manifest.skills || []).map((item) => item.name).sort();
    if (manifest.count !== skillDirs.length) {
        console.error(`manifest.count=${manifest.count} but found ${skillDirs.length} SKILL.md dirs`);
        process.exit(1);
    }
    if (listed.length !== skillDirs.length || listed.some((name, i) => name !== skillDirs[i])) {
        console.error("manifest.skills names do not match skills/bundled/*/SKILL.md directories");
        console.error("manifest:", listed.join(", "));
        console.error("dirs:", skillDirs.join(", "));
        process.exit(1);
    }
    for (const name of listed) {
        if (EXCLUDED_BUNDLED_SKILLS.has(name)) {
            console.error(`excluded skill still bundled: ${name}`);
            process.exit(1);
        }
        if (!existsSync(join(outDir, name, "SKILL.md"))) {
            console.error(`missing SKILL.md for ${name}`);
            process.exit(1);
        }
        const requiredScripts = {
            "character-refs": "scripts/character-refs.mjs",
            "novel-outline": "scripts/novel-outline.mjs",
            "novel-art": "scripts/novel-art.mjs",
            "novel-characters": "scripts/novel-characters.mjs",
            "novel-script": "scripts/novel-script.mjs",
            "novel-staging": "scripts/novel-staging.mjs",
            "novel-storyboard": "scripts/novel-storyboard.mjs",
        };
        const scriptRel = requiredScripts[name];
        if (scriptRel && !existsSync(join(outDir, name, scriptRel))) {
            console.error(`missing ${scriptRel} for ${name}`);
            process.exit(1);
        }
    }
    console.log(`skills:sync --check ok (${manifest.count} skills)`);
}

function main() {
    if (process.argv.includes("--check")) {
        checkBundled();
        return;
    }
    const shouldFetch = process.argv.includes("--fetch");
    if (shouldFetch) ensureVendor();
    if (!existsSync(vendorDir)) {
        console.error("Missing skills/_vendor. Run: bun scripts/sync-bundled-skills.mjs --fetch");
        process.exit(1);
    }

    /** First-party creative-harness skills live only under skills/bundled — stash before wipe. */
    const localPreserve = [];
    if (existsSync(outDir)) {
        for (const entry of readdirSync(outDir, { withFileTypes: true })) {
            if (!entry.isDirectory()) continue;
            const skillMd = join(outDir, entry.name, "SKILL.md");
            if (!existsSync(skillMd)) continue;
            const raw = readFileSync(skillMd, "utf8");
            // Heuristic: local packs mention creative_execute / .minimalist or sit outside vendor sync.
            if (EXCLUDED_BUNDLED_SKILLS.has(entry.name)) continue;
            if (PRESERVED_LOCAL_SKILLS.has(entry.name) || /creative_execute|\.minimalist|fanfic\/spinoff|write_chapters/.test(raw) || entry.name.startsWith("story-")) {
                localPreserve.push(entry.name);
            }
        }
    }
    const stashDir = join(root, "skills/.bundle-stash");
    rmSync(stashDir, { recursive: true, force: true });
    mkdirSync(stashDir, { recursive: true });
    for (const name of localPreserve) {
        cpSync(join(outDir, name), join(stashDir, name), { recursive: true });
    }

    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(outDir, { recursive: true });

    const sources = [];
    const dirs = findSkillDirs(vendorDir).filter((dir) => !dir.includes("/_shanyin_extract"));
    const shanyin = extractShanyin();
    if (shanyin) dirs.push(shanyin);

    const used = new Set();
    for (const src of dirs) {
        const fallback = src.split(/[/\\]/).filter(Boolean).pop() || "skill";
        let name = parseFrontmatterName(join(src, "SKILL.md"), fallback);
        if (used.has(name)) name = `${name}-${normalizeName(fallback)}`;
        if (EXCLUDED_BUNDLED_SKILLS.has(name)) {
            console.log(`skip ${name} (removed from shipped library)`);
            continue;
        }
        used.add(name);
        const dest = join(outDir, name);
        copySkill(src, dest);
        const sourceRepo = relative(vendorDir, src).split(/[/\\]/)[0] || "unknown";
        sources.push({ name, source: sourceRepo, path: `bundled/${name}` });
        console.log(`bundled ${name} ← ${relative(vendorDir, src)}`);
    }

    // Keep existing template / continuity skills in the ship set.
    for (const rel of ["novel-continuity"]) {
        const localScript = join(root, "skills", rel);
        if (!existsSync(join(localScript, "SKILL.md"))) continue;
        const name = parseFrontmatterName(join(localScript, "SKILL.md"), rel);
        if (EXCLUDED_BUNDLED_SKILLS.has(name) || used.has(name)) continue;
        copySkill(localScript, join(outDir, name));
        used.add(name);
        sources.push({ name, source: "local", path: `bundled/${name}` });
        console.log(`bundled ${name} ← skills/${rel}`);
    }

    for (const name of localPreserve) {
        if (EXCLUDED_BUNDLED_SKILLS.has(name) || used.has(name)) continue;
        if (!existsSync(join(stashDir, name, "SKILL.md"))) continue;
        cpSync(join(stashDir, name), join(outDir, name), { recursive: true });
        used.add(name);
        sources.push({ name, source: "local", path: `bundled/${name}` });
        console.log(`bundled ${name} ← local creative pack`);
    }
    rmSync(stashDir, { recursive: true, force: true });

    writeFileSync(
        join(outDir, "manifest.json"),
        JSON.stringify(
            {
                generatedAt: new Date().toISOString(),
                count: sources.length,
                skills: sources.sort((a, b) => a.name.localeCompare(b.name)),
            },
            null,
            2,
        ),
    );
    writeFileSync(
        join(outDir, "ATTRIBUTION.md"),
        [
            "# Bundled screenwriting skills — attribution",
            "",
            "These packages are vendored for offline use in Minimalist Canvas. Licenses remain with upstream authors.",
            "",
            ...sources.map((item) => `- \`${item.name}\` ← \`${item.source}\``),
            "",
            "Upstream repos:",
            "- https://github.com/eternityspring/shuohao-skills",
            "- https://github.com/zenstory-ai/drama-skills",
            "- https://github.com/jtydhr88/screenwriting-skills",
            "",
        ].join("\n"),
    );

    console.log(`\nDone: ${sources.length} skills → skills/bundled/`);
}

main();
