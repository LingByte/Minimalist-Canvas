import { describe, expect, it } from "vitest";

import { composeOriginalIdea, workspaceFromOriginalDraft } from "./types";

describe("original wizard draft", () => {
    it("composes idea and workspace like FM", () => {
        const draft = {
            plot: "都市逆袭",
            theme: "重生",
            era: "现代",
            audience: "女频",
            identity: "大女主",
            episodeLength: "short" as const,
        };
        expect(composeOriginalIdea(draft)).toContain("情节：都市逆袭");
        const workspace = workspaceFromOriginalDraft(draft);
        expect(workspace.writingMode).toBe("original");
        expect(workspace.episodes).toBe(24);
        expect(workspace.style).toBe("现代 · 重生");
        expect(workspace.plot).toBe("都市逆袭");
    });
});
