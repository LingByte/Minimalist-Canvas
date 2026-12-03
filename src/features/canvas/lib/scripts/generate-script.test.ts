import { describe, expect, it } from "vitest";

import { mergeGeneratedContent } from "./generate-script";

describe("mergeGeneratedContent", () => {
    it("appends on generate/continue and replaces on revise", () => {
        expect(mergeGeneratedContent("generate", "old", "new")).toBe("old\n\nnew");
        expect(mergeGeneratedContent("revise", "old", "new")).toBe("new");
        expect(mergeGeneratedContent("continue", "old", "new")).toBe("old\n\nnew");
        expect(mergeGeneratedContent("continue", "", "new")).toBe("new");
    });
});
