import { createZip } from "@canvas/lib/zip";

import mediaSkillMd from "../../../../skills/minimalist-canvas-media/SKILL.md?raw";
import mediaSkillScript from "../../../../skills/minimalist-canvas-media/scripts/canvas-media.mjs?raw";

import gameSkillMd from "../../../../skills/minimalist-canvas-game-assets/SKILL.md?raw";
import gameRoutes from "../../../../skills/minimalist-canvas-game-assets/references/routes.md?raw";
import gameCharacterSheet from "../../../../skills/minimalist-canvas-game-assets/references/character-sheet.md?raw";
import gameActionPack from "../../../../skills/minimalist-canvas-game-assets/references/action-pack.md?raw";
import gameEffectsProps from "../../../../skills/minimalist-canvas-game-assets/references/effects-props.md?raw";
import gamePromptPatterns from "../../../../skills/minimalist-canvas-game-assets/references/prompt-patterns.md?raw";
import gameSkillScript from "../../../../skills/minimalist-canvas-game-assets/scripts/game-assets.mjs?raw";

import memeSkillMd from "../../../../skills/minimalist-canvas-meme-wiki/SKILL.md?raw";
import memeSkillScript from "../../../../skills/minimalist-canvas-meme-wiki/scripts/meme-wiki.mjs?raw";

export type ExternalSkillFile = {
    path: string;
    content: string;
};

export type ExternalSkillDeferredAsset = {
    path: string;
    /** Repo-relative path used in Node/tests; also the public URL suffix after BASE_URL. */
    repoPath: string;
    publicUrl: string;
};

export type ExternalSkillPackId = "media" | "game-assets" | "meme-wiki";

export type ExternalSkillPack = {
    id: ExternalSkillPackId;
    name: string;
    githubPath: string;
    pillar: "novel" | "drama" | "assets" | "media" | "meme";
    files: ExternalSkillFile[];
    /** Large assets not Vite-bundled; resolved when building the zip. */
    deferredAssets?: ExternalSkillDeferredAsset[];
    smokeCommand: (skillFolder: string) => string;
};

function installMarkdown(name: string, treeHint: string, smoke: string, notes = "") {
    return `# Install (Agent Skills)

This zip is a standard Agent Skills package:

\`\`\`
${treeHint}
\`\`\`

Put the folder into any skills directory your agent reads:

| Tool | Project | User / global |
|------|---------|---------------|
| Generic / Codex | \`./skills/\` | — |
| Cursor | \`.cursor/skills/\` | \`~/.cursor/skills/\` |
| Claude Code | \`.claude/skills/\` | \`~/.claude/skills/\` |

\`\`\`bash
unzip -o ${name}.zip
cp -R ${name} .cursor/skills/   # or .claude/skills / skills
\`\`\`

${notes}

\`\`\`bash
${smoke}
\`\`\`

Or: \`npx skills add LingByte/Minimalist-Canvas --skill ${name} -g -y\`
`;
}

const mediaFilesBase: ExternalSkillFile[] = [
    { path: "SKILL.md", content: mediaSkillMd },
    { path: "scripts/canvas-media.mjs", content: mediaSkillScript },
];

const gameFilesBase: ExternalSkillFile[] = [
    { path: "SKILL.md", content: gameSkillMd },
    { path: "references/routes.md", content: gameRoutes },
    { path: "references/character-sheet.md", content: gameCharacterSheet },
    { path: "references/action-pack.md", content: gameActionPack },
    { path: "references/effects-props.md", content: gameEffectsProps },
    { path: "references/prompt-patterns.md", content: gamePromptPatterns },
    { path: "scripts/game-assets.mjs", content: gameSkillScript },
];

const memeFilesBase: ExternalSkillFile[] = [
    { path: "SKILL.md", content: memeSkillMd },
    { path: "scripts/meme-wiki.mjs", content: memeSkillScript },
];

function withInstall(name: string, files: ExternalSkillFile[], smoke: string, notes = ""): ExternalSkillFile[] {
    const treeHint = `${name}/\n${files
        .map((file) => {
            const parts = file.path.split("/");
            return `${"  ".repeat(parts.length - 1)}├── ${parts[parts.length - 1]}`;
        })
        .join("\n")}`;
    return [{ path: "INSTALL.md", content: installMarkdown(name, treeHint, smoke, notes) }, ...files];
}

export const EXTERNAL_SKILL_PACKS: ExternalSkillPack[] = [
    {
        id: "media",
        name: "minimalist-canvas-media",
        githubPath: "skills/minimalist-canvas-media",
        pillar: "media",
        files: withInstall(
            "minimalist-canvas-media",
            mediaFilesBase,
            `node minimalist-canvas-media/scripts/canvas-media.mjs health
node minimalist-canvas-media/scripts/canvas-media.mjs image --prompt "海报" --out ./out.png`,
            "Keep **Minimalist Canvas desktop running**. The app listens on `http://127.0.0.1:17373` and proxies generation through your live channel config.",
        ),
        smokeCommand: (folder) => `node ${folder}/scripts/canvas-media.mjs image --prompt "海报" --out ./out.png`,
    },
    {
        id: "game-assets",
        name: "minimalist-canvas-game-assets",
        githubPath: "skills/minimalist-canvas-game-assets",
        pillar: "assets",
        files: withInstall(
            "minimalist-canvas-game-assets",
            gameFilesBase,
            `node minimalist-canvas-game-assets/scripts/game-assets.mjs health
node minimalist-canvas-game-assets/scripts/game-assets.mjs layout --name hero --out ./game-assets`,
        ),
        smokeCommand: (folder) =>
            `node ${folder}/scripts/game-assets.mjs layout --name hero --out ./game-assets`,
    },
    {
        id: "meme-wiki",
        name: "minimalist-canvas-meme-wiki",
        githubPath: "skills/minimalist-canvas-meme-wiki",
        pillar: "meme",
        files: withInstall(
            "minimalist-canvas-meme-wiki",
            memeFilesBase,
            `node minimalist-canvas-meme-wiki/scripts/meme-wiki.mjs stats
node minimalist-canvas-meme-wiki/scripts/meme-wiki.mjs lookup "绝绝子"
node minimalist-canvas-meme-wiki/scripts/meme-wiki.mjs pack "校园" --limit 6`,
            "Offline Chinese meme wiki. JSON lives under `assets/meme-wiki.json` (~12MB). No network, no desktop app required.",
        ),
        deferredAssets: [
            {
                path: "assets/meme-wiki.json",
                repoPath: "skills/minimalist-canvas-meme-wiki/assets/meme-wiki.json",
                publicUrl: "agent/meme-wiki.json",
            },
        ],
        smokeCommand: (folder) => `node ${folder}/scripts/meme-wiki.mjs pack "校园" --limit 6`,
    },
];

export function getExternalSkillPack(id: ExternalSkillPackId | string) {
    return EXTERNAL_SKILL_PACKS.find((pack) => pack.id === id) || EXTERNAL_SKILL_PACKS[0];
}

export function parseExternalSkillFrontmatter(markdown: string, fallbackName: string) {
    const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
    if (!match) return { name: fallbackName, description: "", body: markdown };
    const yaml = match[1];
    const body = match[2].trimStart();
    const name = yaml.match(/^name:\s*(.+)$/m)?.[1]?.trim() || fallbackName;
    const descriptionBlock = yaml.match(/^description:\s*>-\s*\n((?:[ \t]+.+\n?)+)/m)?.[1];
    const descriptionInline = yaml.match(/^description:\s*(.+)$/m)?.[1]?.trim();
    const description = (descriptionBlock || descriptionInline || "")
        .split("\n")
        .map((line) => line.replace(/^[ \t]+/, "").trimEnd())
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
    return { name, description, body };
}

export function formatExternalSkillTree(name: string, files: ExternalSkillFile[]) {
    const lines = [`${name}/`];
    const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path));
    const dirs = new Set<string>();
    for (const file of sorted) {
        const parts = file.path.split("/");
        for (let i = 0; i < parts.length - 1; i += 1) {
            const dir = parts.slice(0, i + 1).join("/");
            if (dirs.has(dir)) continue;
            dirs.add(dir);
            lines.push(`${"  ".repeat(i)}├── ${parts[i]}/`);
        }
        const depth = parts.length - 1;
        lines.push(`${"  ".repeat(depth)}├── ${parts[depth]}`);
    }
    return lines.join("\n");
}

async function resolveDeferredAsset(asset: ExternalSkillDeferredAsset): Promise<string> {
    // Node / vitest: read from the repo so we never Vite-bundle the 12MB JSON.
    if (typeof process !== "undefined" && process.versions?.node) {
        const { readFile } = await import("node:fs/promises");
        const { dirname, join } = await import("node:path");
        const { fileURLToPath } = await import("node:url");
        const here = dirname(fileURLToPath(import.meta.url));
        const root = join(here, "../../../..");
        return readFile(join(root, asset.repoPath), "utf8");
    }
    const base = (import.meta.env.BASE_URL || "/").replace(/\/?$/, "/");
    const response = await fetch(`${base}${asset.publicUrl.replace(/^\//, "")}`);
    if (!response.ok) throw new Error(`Failed to load ${asset.path}: ${response.status}`);
    return response.text();
}

export async function buildExternalSkillPackZip(pack: ExternalSkillPack) {
    const files = [...pack.files];
    for (const asset of pack.deferredAssets || []) {
        files.push({ path: asset.path, content: await resolveDeferredAsset(asset) });
    }
    return createZip(
        files.map((file) => ({
            name: `${pack.name}/${file.path}`,
            data: file.content,
        })),
    );
}

/** @deprecated Prefer EXTERNAL_SKILL_PACKS / getExternalSkillPack */
export const EXTERNAL_MEDIA_SKILL_NAME = "minimalist-canvas-media";
export const EXTERNAL_MEDIA_SKILL_ZIP = `${EXTERNAL_MEDIA_SKILL_NAME}.zip`;
export const EXTERNAL_MEDIA_SKILL_FILES = getExternalSkillPack("media").files;
export async function buildExternalMediaSkillZip() {
    return buildExternalSkillPackZip(getExternalSkillPack("media"));
}
