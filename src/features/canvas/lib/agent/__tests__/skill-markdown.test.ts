import { describe, expect, it } from "vitest";

import { applyCanvasSkillOverlay, canvasSkillPlaybook } from "@canvas/lib/agent/canvas-skill-overlay";
import { parseSkillFrontmatter, parseSkillMarkdown } from "@canvas/lib/agent/skill-markdown";
import { canvasSkillRuntimeNote, compareNovelSkills, skillCardBlurb, skillSummary } from "@canvas/lib/agent/skill-display";

const normalize = (value: string) =>
    value
        .trim()
        .toLowerCase()
        .replace(/[_\s]+/g, "-")
        .replace(/[^a-z0-9-]/g, "");

describe("skill markdown frontmatter", () => {
    it("reads YAML literal descriptions instead of leaving a pipe", () => {
        const parsed = parseSkillMarkdown(
            `---\nname: novel-outline\ndescription: |\n  把一本小说改编成短剧大纲五件套。\n  Use when asked to 改编大纲。\n---\n\n## body\n`,
            "novel-outline",
            normalize,
        );
        expect(parsed?.description).toContain("短剧大纲五件套");
        expect(parsed?.description).not.toBe("|");
    });

    it("keeps single-line descriptions", () => {
        const meta = parseSkillFrontmatter('name: demo\ndescription: "Hello: world"\n');
        expect(meta.description).toBe("Hello: world");
    });
});

describe("skill display helpers", () => {
    it("summarizes the first human sentence", () => {
        expect(skillSummary("把一本小说改编成短剧大纲五件套。产出 outline.json。\nUse when asked to 改编大纲。")).toBe("把一本小说改编成短剧大纲五件套。");
    });

    it("prefers a short clause before a long colon dump", () => {
        expect(skillSummary("把一本小说改编成短剧大纲五件套：改编说明、人物表、爽点表、分集梗概、资产清单。")).toBe(
            "把一本小说改编成短剧大纲五件套",
        );
    });

    it("prefers localized card blurbs over vendor descriptions", () => {
        expect(skillCardBlurb("很长的上游描述", "把小说拆成改编说明、人物、爽点和分集大纲。")).toBe(
            "把小说拆成改编说明、人物、爽点和分集大纲。",
        );
    });

    it("orders the novel adaptation pipeline", () => {
        const names = ["novel-storyboard", "novel-outline", "character-refs"].sort((a, b) => compareNovelSkills({ name: a }, { name: b }));
        expect(names).toEqual(["novel-outline", "character-refs", "novel-storyboard"]);
    });

    it("tells the canvas agent not to fake script runs", () => {
        expect(canvasSkillRuntimeNote("novel-outline")).toContain(".minimalist/skills/novel-outline/");
        expect(canvasSkillRuntimeNote("novel-outline")).toContain("cannot execute Node");
        expect(canvasSkillRuntimeNote("character-refs")).toContain("workbench_image_generate");
    });
});

describe("canvas skill overlay", () => {
    it("prepends canvas playbooks once", () => {
        const overlaid = applyCanvasSkillOverlay({
            name: "novel-outline",
            instructions: "## novel-outline\n写大纲。",
        });
        expect(overlaid.instructions.startsWith("## 在至简画布中")).toBe(true);
        expect(overlaid.instructions).toContain("不能自动执行 Node");
        expect(applyCanvasSkillOverlay(overlaid).instructions).toBe(overlaid.instructions);
    });

    it("leaves unrelated skills unchanged", () => {
        expect(canvasSkillPlaybook("humanizer-chinese")).toBe("");
        expect(applyCanvasSkillOverlay({ name: "humanizer-chinese", instructions: "润色。" }).instructions).toBe("润色。");
    });
});
