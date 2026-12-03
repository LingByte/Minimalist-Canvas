import { describe, expect, it } from "vitest";

import { productionImageLogClientId, productionVideoLogClientId } from "./generation";

describe("production generation log ids", () => {
    it("builds stable video client ids from task id", () => {
        expect(productionVideoLogClientId(" task-1 ")).toBe("production-video:task-1");
        expect(productionVideoLogClientId("task-1")).toBe(productionVideoLogClientId("task-1"));
    });

    it("builds unique image client ids per attempt", () => {
        const first = productionImageLogClientId("asset-a");
        const second = productionImageLogClientId("asset-a");
        expect(first.startsWith("production-image:asset-a:")).toBe(true);
        expect(second.startsWith("production-image:asset-a:")).toBe(true);
        expect(first).not.toBe(second);
    });
});
