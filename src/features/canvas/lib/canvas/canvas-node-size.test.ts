import { describe, expect, it } from "vitest";

import { fitNodeSize, imageNodeSizeFromUpload, layoutMultiFilePositions, nodeSizeFromRatio } from "./canvas-node-size";

describe("canvas-node-size", () => {
    it("fits media into the target box", () => {
        expect(fitNodeSize(2000, 1000, 520, 360)).toEqual({ width: 520, height: 260 });
        expect(fitNodeSize(100, 100, 520, 360)).toEqual({ width: 360, height: 360 });
    });

    it("derives size from aspect ratio hints", () => {
        expect(nodeSizeFromRatio("16:9", 520, 360)?.width).toBe(520);
        expect(nodeSizeFromRatio("bad", 520, 360)).toBeNull();
    });

    it("prefers measured pixels for uploads", () => {
        expect(imageNodeSizeFromUpload(1000, 500, "1:1", 520, 360)).toEqual({ width: 520, height: 260 });
        expect(imageNodeSizeFromUpload(0, 0, "1:1", 520, 360)).toEqual({ width: 360, height: 360 });
    });

    it("lays out multiple drops in a grid around the origin", () => {
        const positions = layoutMultiFilePositions(4, { x: 100, y: 100 }, { cellWidth: 100, cellHeight: 100, columns: 2, gap: 0 });
        expect(positions).toHaveLength(4);
        expect(positions[0]).toEqual({ x: 50, y: 50 });
        expect(positions[1]).toEqual({ x: 150, y: 50 });
        expect(layoutMultiFilePositions(0, { x: 0, y: 0 })).toEqual([]);
    });
});
