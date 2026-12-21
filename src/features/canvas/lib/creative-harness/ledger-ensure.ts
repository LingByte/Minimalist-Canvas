import { MINIMALIST_DIR, minimalistScaffoldFiles, workspaceScaffoldDirs } from "@canvas/lib/project-scaffold";

import type { HarnessFileStore } from "./contracts";
import { FOUNDATION_MIN_SUBSTANCE, substanceLength } from "./length-metrics";
import { LONGFORM } from "./paths";

const REQUIRED_NOVEL_FILES = [
    LONGFORM.projectJson,
    LONGFORM.outline,
    LONGFORM.worldView,
    LONGFORM.writingRules,
    LONGFORM.currentState,
    LONGFORM.hooks,
    LONGFORM.summaries,
    LONGFORM.styleSample,
    LONGFORM.authorIntent,
    LONGFORM.currentFocus,
    LONGFORM.characterMatrix,
    `${LONGFORM.volumesDir}/volume-01.md`,
    `${LONGFORM.charactersDir}/_template.md`,
    `${LONGFORM.charactersDir}/README.md`,
    `${MINIMALIST_DIR}/AGENTS.md`,
    `${MINIMALIST_DIR}/skills/novel-continuity/SKILL.md`,
    `${MINIMALIST_DIR}/skills/novel-continuity/references/state-projection.md`,
    `${MINIMALIST_DIR}/skills/novel-continuity/references/hook-ledger.md`,
    `${MINIMALIST_DIR}/skills/novel-continuity/references/volume-and-roster.md`,
    `${MINIMALIST_DIR}/skills/humanizer-chinese/SKILL.md`,
    `${MINIMALIST_DIR}/skills/aigc-check/SKILL.md`,
] as const;

/** Create missing novel continuity templates only; never overwrite existing files. */
export async function ensureNovelContinuityLedger(
    files: HarnessFileStore,
    projectName = "Untitled",
): Promise<{ created: string[] }> {
    const templates = minimalistScaffoldFiles(projectName, "novel");
    const created: string[] = [];

    for (const dir of workspaceScaffoldDirs("novel")) {
        const marker = `${dir}/.gitkeep`;
        if (!(await files.exists(marker)) && !(await files.exists(dir))) {
            // Ensure directory exists by writing a keep file only if the dir listing would be empty.
            // Prefer scaffold dirs that already have real files.
            if (dir === "chapters" || dir.endsWith("/aigc") || dir.includes("skills")) {
                // skip keep if real content will be written
            }
        }
    }

    for (const rel of REQUIRED_NOVEL_FILES) {
        if (await files.exists(rel)) continue;
        const key = rel.startsWith(`${MINIMALIST_DIR}/`) ? rel.slice(MINIMALIST_DIR.length + 1) : null;
        const body = key && templates[key] != null ? templates[key] : defaultStub(rel, projectName);
        await files.writeText(rel, body);
        created.push(rel);
    }

    // Ensure chapters dir exists via keep if empty
    if (!(await files.exists(`${LONGFORM.chaptersDir}/.gitkeep`))) {
        const listing = await files.list(LONGFORM.chaptersDir).catch(() => ({ files: [] as string[], directories: [] as string[] }));
        if (!listing.files.length) {
            await files.writeText(`${LONGFORM.chaptersDir}/.gitkeep`, "");
            created.push(`${LONGFORM.chaptersDir}/.gitkeep`);
        }
    }

    if (!(await files.exists(LONGFORM.workManifest))) {
        const now = new Date().toISOString();
        const manifest = JSON.stringify(
            {
                version: 2,
                id: "default",
                profileId: "longform-novel",
                title: projectName,
                status: "draft",
                artifacts: [],
                createdAt: now,
                updatedAt: now,
            },
            null,
            2,
        );
        await files.writeText(LONGFORM.workManifest, manifest);
        created.push(LONGFORM.workManifest);
    } else {
        // Migrate v1 → v2 in place (never wipe artifacts if already v2).
        try {
            const { migrateWorkManifest, writeWorkManifest } = await import("./artifact-revisions");
            const raw = JSON.parse(await files.readText(LONGFORM.workManifest)) as Record<string, unknown>;
            if (Number(raw.version) < 2 || !Array.isArray(raw.artifacts)) {
                await writeWorkManifest(files, migrateWorkManifest({ ...raw, title: raw.title || projectName }));
            }
        } catch {
            // leave existing manifest
        }
    }

    return { created };
}

function defaultStub(rel: string, projectName: string): string {
    if (rel.endsWith("project.json")) {
        return JSON.stringify({ kind: "novel", title: projectName, status: "drafting" }, null, 2);
    }
    return `# ${projectName}\n\n（自动补全的占位文件，请按需填写。）\n`;
}

export async function isLongformFoundationReady(files: HarnessFileStore): Promise<{ ready: boolean; missing: string[] }> {
    const required = [
        LONGFORM.projectJson,
        LONGFORM.outline,
        LONGFORM.writingRules,
        LONGFORM.currentState,
        LONGFORM.hooks,
        `${LONGFORM.volumesDir}/volume-01.md`,
    ];
    const missing: string[] = [];
    for (const path of required) {
        if (!(await files.exists(path))) missing.push(path);
    }
    return { ready: missing.length === 0, missing };
}

/**
 * True only after create_book architect has committed (not mere ensure/scaffold placeholders).
 * Scaffold project.json has empty genre and no volumes; create_book always sets both.
 */
export async function isCreateBookArchitectComplete(files: HarnessFileStore): Promise<boolean> {
    if (!(await files.exists(LONGFORM.projectJson))) return false;
    try {
        const project = JSON.parse(await files.readText(LONGFORM.projectJson)) as {
            foundationBuiltAt?: unknown;
            volumes?: unknown;
            genre?: unknown;
        };
        if (typeof project.foundationBuiltAt === "string" && project.foundationBuiltAt.trim()) {
            // create_book stamps this unconditionally; trust the stamp only when the outline
            // carries real content rather than a placeholder template.
            try {
                return substanceLength(await files.readText(LONGFORM.outline)) >= FOUNDATION_MIN_SUBSTANCE;
            } catch {
                return false;
            }
        }
        const volumes = Number(project.volumes);
        const genre = typeof project.genre === "string" ? project.genre.trim() : "";
        return Number.isFinite(volumes) && volumes >= 1 && genre.length > 0;
    } catch {
        return false;
    }
}
