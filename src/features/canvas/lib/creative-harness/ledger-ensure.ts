import { MINIMALIST_DIR, minimalistScaffoldFiles, workspaceScaffoldDirs } from "@canvas/lib/project-scaffold";

import type { HarnessFileStore } from "./contracts";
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
        const manifest = JSON.stringify(
            {
                version: 1,
                profileId: "longform-novel",
                title: projectName,
                createdAt: new Date().toISOString(),
            },
            null,
            2,
        );
        await files.writeText(LONGFORM.workManifest, manifest);
        created.push(LONGFORM.workManifest);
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
