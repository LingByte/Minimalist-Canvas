import { describe, expect, it } from "vitest";

import type { BuiltinSkill } from "@canvas/lib/agent/builtin-skills";
import { createMemoryHarnessFileStore } from "../tauri-file-store";
import {
    MissingRequiredSkillsError,
    resolveProfileSkillActivations,
} from "../skills/activations";
import { listLinkedSkillResourcePaths, hydrateSkillResources } from "../skills/skill-resources";
import {
    acceptArtifactRevision,
    adoptWorkRevision,
    ArtifactRevisionConflictError,
    readWorkManifest,
    sha256Checksum,
} from "../artifact-revisions";
import {
    loadPersistedPlan,
    planFromPlannerJson,
    resolveGovernedPlan,
    savePersistedPlan,
} from "../persisted-governed-plan";
import { applySelectionReplacements, normalizeAuthorEditScope } from "../text-range-edits";
import { requireProfile } from "../profiles";

const skill = (name: string, instructions: string, files?: Record<string, string>): BuiltinSkill => ({
    name,
    description: name,
    instructions,
    path: `test:${name}`,
    files,
});

describe("profile skill activations", () => {
    it("fail-closes when required skills are missing", () => {
        const profile = requireProfile("longform-novel");
        expect(() =>
            resolveProfileSkillActivations([skill("other", "x")], profile),
        ).toThrow(MissingRequiredSkillsError);
    });

    it("hydrates linked references into guidance", () => {
        const profile = requireProfile("longform-novel");
        const skills = [
            skill("novel-continuity", "See `references/hook-ledger.md`", {
                "references/hook-ledger.md": "# hooks\nopen then resolve",
            }),
            skill("longform-writing", "See `references/foundation-design.md`", {
                "references/foundation-design.md": "# foundation\nconflict must scale",
            }),
        ];
        const resolved = resolveProfileSkillActivations(skills, profile, { hydrateReferences: true });
        expect(resolved.forcedSkillIds).toEqual(["novel-continuity", "longform-writing"]);
        expect(resolved.guidance).toContain("hook-ledger.md");
        expect(resolved.guidance).toContain("foundation-design.md");
        expect(resolved.guidance).toContain("不授予写文件");
    });

    it("lists linked reference paths from skill body", () => {
        expect(listLinkedSkillResourcePaths("a `references/a.md` and [x](references/b.md)")).toEqual([
            "references/a.md",
            "references/b.md",
        ]);
        const resources = hydrateSkillResources(
            skill("s", "`references/a.md`", { "references/a.md": "body-a", "references/other.md": "other" }),
            "other",
        );
        expect(resources.some((item) => item.path === "references/a.md")).toBe(true);
        expect(resources.some((item) => item.path === "references/other.md")).toBe(true);
    });
});

describe("artifact revisions", () => {
    it("accepts content-addressed revisions and adopts parents", async () => {
        const files = createMemoryHarnessFileStore({});
        const first = await acceptArtifactRevision(files, {
            path: "notes/draft.md",
            content: "v1\n",
            accept: true,
        });
        expect(first.revisionId.startsWith("rev-")).toBe(true);
        expect(first.checksum.startsWith("sha256:")).toBe(true);

        const second = await acceptArtifactRevision(files, {
            path: "notes/draft.md",
            content: "v2\n",
            accept: true,
            expectedRevisionId: first.revisionId,
        });
        expect(second.previousRevisionId).toBe(first.revisionId);
        expect(await files.readText("notes/draft.md")).toBe("v2\n");

        await expect(
            acceptArtifactRevision(files, {
                path: "notes/draft.md",
                content: "v3\n",
                expectedRevisionId: first.revisionId,
            }),
        ).rejects.toBeInstanceOf(ArtifactRevisionConflictError);

        const adopted = await adoptWorkRevision(files, {
            artifactId: second.artifactId,
            revisionId: first.revisionId,
            expectedCurrentRevisionId: second.revisionId,
        });
        expect(adopted.revisionId).toBe(first.revisionId);
        expect(await files.readText("notes/draft.md")).toBe("v1\n");

        const manifest = await readWorkManifest(files);
        expect(manifest.version).toBe(2);
        expect(manifest.artifacts[0]?.currentRevisionId).toBe(first.revisionId);
    });

    it("computes stable sha256 checksums", async () => {
        const a = await sha256Checksum("hello");
        const b = await sha256Checksum("hello");
        expect(a).toBe(b);
        expect(a).toMatch(/^sha256:[0-9a-f]{64}$/);
    });
});

describe("governed plan", () => {
    it("reuses persisted plan when external context is empty", async () => {
        const files = createMemoryHarnessFileStore({});
        const created = planFromPlannerJson(
            1,
            { title: "开端", intent: "引出冲突", beats: ["相遇"], mustKeep: ["语气克制"] },
            ["input"],
        );
        await savePersistedPlan(files, created);

        let plannerCalls = 0;
        const resolved = await resolveGovernedPlan(files, 1, {
            reuseExistingIntentWhenContextMissing: true,
            externalContext: "",
            create: async () => {
                plannerCalls += 1;
                return created;
            },
        });
        expect(plannerCalls).toBe(0);
        expect(resolved.intent.goal).toBe("引出冲突");
        expect(resolved.planner?.title).toBe("开端");

        await resolveGovernedPlan(files, 1, {
            reuseExistingIntentWhenContextMissing: true,
            externalContext: "改成更狠的开场",
            create: async () => {
                plannerCalls += 1;
                return planFromPlannerJson(1, { title: "新开端", intent: "加压", beats: ["冲突"] }, ["new"]);
            },
        });
        expect(plannerCalls).toBe(1);
        const loaded = await loadPersistedPlan(files, 1);
        expect(loaded?.intent.goal).toBe("加压");
    });
});

describe("scoped author edits", () => {
    it("applies selection replacements without touching surrounding lines", () => {
        const content = ["alpha", "bravo", "charlie", "delta"].join("\n");
        const scope = normalizeAuthorEditScope(
            {
                wholeDocument: false,
                selections: [{ startLine: 2, endLine: 3, text: "bravo\ncharlie" }],
            },
            content,
        );
        const next = applySelectionReplacements(content, scope.selections, {
            selection_0: "BETA\nGAMMA",
        });
        expect(next).toBe(["alpha", "BETA", "GAMMA", "delta"].join("\n"));
    });

    it("rejects mismatched selection text", () => {
        expect(() =>
            normalizeAuthorEditScope(
                {
                    wholeDocument: false,
                    selections: [{ startLine: 1, endLine: 1, text: "nope" }],
                },
                "alpha\nbravo",
            ),
        ).toThrow(/mismatch/i);
    });
});
