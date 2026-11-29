import { describe, expect, it } from "vitest";

import { releaseTypeLabel, releaseTypeTone } from "./release-labels";

describe("release-labels", () => {
    const t = ((key: string) => `t:${key}`) as never;

    it("maps Chinese and English changelog tags", () => {
        expect(releaseTypeTone("新增")).toBe("added");
        expect(releaseTypeTone("修复")).toBe("fixed");
        expect(releaseTypeTone("Optimized")).toBe("optimized");
        expect(releaseTypeTone("mystery")).toBe("default");
    });

    it("localizes known labels and passes through unknown ones", () => {
        expect(releaseTypeLabel("新增", t)).toBe("t:version.types.added");
        expect(releaseTypeLabel("Custom", t)).toBe("Custom");
    });
});
