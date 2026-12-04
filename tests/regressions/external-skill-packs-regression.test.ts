import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
    EXTERNAL_SKILL_PACKS,
    buildExternalSkillPackZip,
    getExternalSkillPack,
} from "@canvas/lib/external-skill-packs";
import { readZip } from "@canvas/lib/zip";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

describe("regression: external skill packs", () => {
    it("ships every pack file under skills/ and exposes both pack ids", () => {
        expect(EXTERNAL_SKILL_PACKS.map((pack) => pack.id)).toEqual(["media", "game-assets", "meme-wiki"]);
        for (const pack of EXTERNAL_SKILL_PACKS) {
            expect(fs.existsSync(path.join(root, pack.githubPath, "SKILL.md"))).toBe(true);
            for (const file of pack.files) {
                if (file.path === "INSTALL.md") continue;
                expect(
                    fs.existsSync(path.join(root, pack.githubPath, file.path)),
                    `${pack.id}:${file.path}`,
                ).toBe(true);
                expect(file.content.length).toBeGreaterThan(0);
            }
            for (const asset of pack.deferredAssets || []) {
                expect(fs.existsSync(path.join(root, asset.repoPath)), `${pack.id}:${asset.path}`).toBe(true);
            }
        }

        const integrate = fs.readFileSync(
            path.join(root, "src/features/canvas/pages/integrate/index.tsx"),
            "utf8",
        );
        expect(integrate).toContain("buildExternalSkillPackZip");
        expect(integrate).toContain("EXTERNAL_SKILL_PACKS");
        expect(integrate).toContain("getExternalSkillPack");
    });

    it("builds a media zip with SKILL.md at the pack root path", async () => {
        const pack = getExternalSkillPack("media");
        const zip = await buildExternalSkillPackZip(pack);
        const entries = await readZip(zip);
        expect(entries.has(`${pack.name}/SKILL.md`)).toBe(true);
        expect(entries.has(`${pack.name}/scripts/canvas-media.mjs`)).toBe(true);
        expect(entries.has(`${pack.name}/INSTALL.md`)).toBe(true);
    });

    it("builds a meme-wiki zip that includes the JSON asset", async () => {
        const pack = getExternalSkillPack("meme-wiki");
        const zip = await buildExternalSkillPackZip(pack);
        const entries = await readZip(zip);
        expect(entries.has(`${pack.name}/SKILL.md`)).toBe(true);
        expect(entries.has(`${pack.name}/scripts/meme-wiki.mjs`)).toBe(true);
        expect(entries.has(`${pack.name}/assets/meme-wiki.json`)).toBe(true);
        const json = entries.get(`${pack.name}/assets/meme-wiki.json`);
        const size = json instanceof Blob ? json.size : typeof json === "string" ? json.length : 0;
        expect(size).toBeGreaterThan(1_000_000);
    });
});
