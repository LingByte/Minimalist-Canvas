import type { BuiltinSkill, BuiltinSkillPackageEntry } from "@canvas/lib/agent/builtin-skills";
import { applyCanvasSkillOverlay } from "@canvas/lib/agent/canvas-skill-overlay";
import { parseSkillMarkdown } from "@canvas/lib/agent/skill-markdown";

/**
 * Build-time bundled screenwriting skills under skills/bundled/.
 * Synced via: bun scripts/sync-bundled-skills.mjs [--fetch]
 *
 * Kept free of imports from builtin-skills runtime helpers to avoid circular deps.
 */
const skillMdModules = import.meta.glob("../../../../../skills/bundled/*/SKILL.md", {
    query: "?raw",
    eager: true,
    import: "default",
}) as Record<string, string>;

const packageTextModules = import.meta.glob(
    [
        "../../../../../skills/bundled/*/references/**/*.{md,txt,json,yml,yaml,toml,csv,tsv}",
        "../../../../../skills/bundled/*/scripts/**/*.{mjs,js,cjs,ts,py,sh,md,txt,json}",
        "../../../../../skills/bundled/*/examples/**/*.{md,txt,json}",
    ],
    {
        query: "?raw",
        eager: true,
        import: "default",
    },
) as Record<string, string>;

const previewModules = import.meta.glob("../../../../../skills/bundled/*/assets/report.webp", {
    eager: true,
    query: "?url",
    import: "default",
}) as Record<string, string>;

let cached: BuiltinSkill[] | null = null;

export function loadBundledShippedSkills(): BuiltinSkill[] {
    if (cached) return cached;
    const byDir = new Map<string, { skillMd?: string; files: Record<string, string>; previewUrl?: string }>();

    for (const [modulePath, content] of Object.entries(skillMdModules)) {
        const dir = skillDirFromModulePath(modulePath);
        if (!dir) continue;
        const entry = byDir.get(dir) || { files: {} };
        entry.skillMd = asText(content);
        byDir.set(dir, entry);
    }

    for (const [modulePath, content] of Object.entries(packageTextModules)) {
        const dir = skillDirFromModulePath(modulePath);
        if (!dir) continue;
        const relative = relativeUnderSkill(modulePath, dir);
        if (!relative) continue;
        const entry = byDir.get(dir) || { files: {} };
        entry.files[relative] = asText(content);
        byDir.set(dir, entry);
    }

    for (const [modulePath, url] of Object.entries(previewModules)) {
        const dir = skillDirFromModulePath(modulePath);
        if (!dir) continue;
        const entry = byDir.get(dir) || { files: {} };
        entry.previewUrl = asText(url);
        byDir.set(dir, entry);
    }

    const skills: BuiltinSkill[] = [];
    for (const [dir, payload] of byDir) {
        if (!payload.skillMd?.trim()) continue;
        const parsed = parseSkillMarkdown(payload.skillMd, dir, normalizeName);
        if (!parsed) continue;
        const overlaid = applyCanvasSkillOverlay(parsed);
        const files = payload.files;
        const packageEntries = buildEntries(files, payload.skillMd.length, payload.previewUrl);
        skills.push({
            ...overlaid,
            path: `shipped:bundled/${parsed.name}`,
            ...(Object.keys(files).length ? { files } : {}),
            ...(packageEntries.length ? { packageEntries } : {}),
            ...(payload.previewUrl ? { previewUrl: payload.previewUrl } : {}),
        });
    }

    cached = skills.sort((a, b) => a.name.localeCompare(b.name));
    return cached;
}

function asText(value: unknown) {
    return typeof value === "string" ? value : String(value ?? "");
}

function skillDirFromModulePath(modulePath: string) {
    const marker = "/skills/bundled/";
    const normalized = modulePath.replace(/\\/g, "/");
    const idx = normalized.indexOf(marker);
    if (idx < 0) return "";
    return normalized.slice(idx + marker.length).split("/")[0] || "";
}

function relativeUnderSkill(modulePath: string, dir: string) {
    const marker = `/skills/bundled/${dir}/`;
    const normalized = modulePath.replace(/\\/g, "/");
    const idx = normalized.indexOf(marker);
    if (idx < 0) return "";
    return normalized.slice(idx + marker.length);
}

function normalizeName(value: string) {
    return value
        .trim()
        .toLowerCase()
        .replace(/[_\s]+/g, "-")
        .replace(/[^a-z0-9-]/g, "")
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, "");
}

function buildEntries(files: Record<string, string>, skillMdBytes: number, previewUrl?: string): BuiltinSkillPackageEntry[] {
    const entries: BuiltinSkillPackageEntry[] = [
        { path: "SKILL.md", bytes: skillMdBytes, role: "skill", encoding: "text" },
    ];
    for (const [path, body] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
        const role = path.startsWith("references/")
            ? "reference"
            : path.startsWith("scripts/")
              ? "script"
              : path.startsWith("assets/")
                ? "asset"
                : "other";
        entries.push({
            path,
            bytes: new TextEncoder().encode(body).byteLength,
            role,
            encoding: "text",
        });
    }
    if (previewUrl) {
        entries.push({ path: "assets/report.webp", bytes: 0, role: "asset", encoding: "none" });
    }
    return entries;
}
