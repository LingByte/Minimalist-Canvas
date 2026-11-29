import { describe, expect, it } from "vitest";

import { CanvasNodeType } from "@canvas/types/canvas";

import {
    applyNodeConfigPatch,
    audioMetadata,
    createCanvasNode,
    imageMetadata,
    videoMetadata,
} from "./canvas-node-factory";

describe("canvas-node-factory", () => {
    it("creates centered nodes with defaults", () => {
        const node = createCanvasNode(CanvasNodeType.Image, { x: 100, y: 100 });
        expect(node.type).toBe(CanvasNodeType.Image);
        expect(node.position.x).toBe(100 - node.width / 2);
        expect(node.position.y).toBe(100 - node.height / 2);
        expect(node.metadata?.status).toBe("idle");
    });

    it("builds media metadata helpers", () => {
        expect(imageMetadata({ url: "u", storageKey: "image:1", width: 10, height: 20, bytes: 3, mimeType: "image/png" })).toMatchObject({
            content: "u",
            storageKey: "image:1",
            status: "success",
        });
        expect(videoMetadata({ url: "v", storageKey: "media:1", bytes: 9, mimeType: "video/mp4" })).toMatchObject({
            content: "v",
            status: "success",
        });
        expect(audioMetadata({ url: "a", storageKey: "media:2", bytes: 4, mimeType: "" })).toMatchObject({
            mimeType: "audio/mpeg",
            status: "success",
        });
    });

    it("applies config patches and can resize empty image nodes", () => {
        const node = createCanvasNode(CanvasNodeType.Image, { x: 0, y: 0 }, { content: "", status: "idle" });
        const next = applyNodeConfigPatch(node, { size: "16:9", model: "demo" });
        expect(next.metadata?.model).toBe("demo");
        expect(next.width).toBeGreaterThan(0);
        expect(next.height).toBeGreaterThan(0);
    });
});
