import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { isShippedBuiltinSkill } from "@canvas/lib/agent/builtin-skills";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(rel: string) {
    return fs.readFileSync(path.join(root, rel), "utf8");
}

describe("regression: skills hide / delete", () => {
    it("treats only shipped paths as non-uninstallable", () => {
        expect(isShippedBuiltinSkill({ name: "script-generation", path: "shipped:bundled/script-generation" })).toBe(true);
        expect(isShippedBuiltinSkill({ name: "script-generation", path: "/tmp/skills/script-generation/SKILL.md" })).toBe(false);
    });

    it("skills page exposes hide + restore controls", () => {
        const page = read("src/features/canvas/pages/skills/index.tsx");
        expect(page).toContain("hide");
        expect(page).toContain("unhide");
        expect(page).toContain("setShowHidden");
        expect(page).toContain("showHidden");

        const store = read("src/features/canvas/stores/use-builtin-skill-store.ts");
        expect(store).toContain("HIDDEN_KEY");
        expect(store).toContain("visibleSkills");
    });
});
