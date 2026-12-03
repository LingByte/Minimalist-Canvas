import { describe, expect, it } from "vitest";

import { resolveBoundSkills, skillInstructionBlock } from "./resolve";
import type { BuiltinSkill } from "@canvas/lib/agent/builtin-skills";

const skills: BuiltinSkill[] = [
    {
        name: "asset-breakdown",
        description: "breakdown",
        instructions: "do breakdown",
        path: "shipped:asset-breakdown",
    },
];

describe("skill-slots resolve", () => {
    it("resolves a bound skill by name", () => {
        expect(resolveBoundSkills("asset.breakdown", { "asset.breakdown": "asset-breakdown" }, skills)).toEqual([
            skills[0],
        ]);
        expect(resolveBoundSkills("asset.breakdown", {}, skills)).toEqual([]);
        expect(resolveBoundSkills("storyboard", { storyboard: "missing" }, skills)).toEqual([]);
    });

    it("builds instruction block", () => {
        expect(skillInstructionBlock(skills)).toContain("## Skill: asset-breakdown");
        expect(skillInstructionBlock([])).toBe("");
    });
});
