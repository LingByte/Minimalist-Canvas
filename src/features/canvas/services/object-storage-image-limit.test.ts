import { describe, expect, it } from "vitest";

import { assertCanvasMediaUploadSize, QIHUO_MAX_IMAGE_UPLOAD_BYTES } from "@canvas/services/object-storage";

describe("canvas image upload limit", () => {
    it("allows images up to 30MB", () => {
        expect(QIHUO_MAX_IMAGE_UPLOAD_BYTES).toBe(30 * 1024 * 1024);
        expect(() => assertCanvasMediaUploadSize(9 * 1024 * 1024, "image/png", "ref.png")).not.toThrow();
        expect(() => assertCanvasMediaUploadSize(QIHUO_MAX_IMAGE_UPLOAD_BYTES, "image/jpeg", "ref.jpg")).not.toThrow();
    });

    it("rejects images over 30MB with the compress hint", () => {
        expect(() => assertCanvasMediaUploadSize(QIHUO_MAX_IMAGE_UPLOAD_BYTES + 1, "image/png", "big.png")).toThrow(/30MB/);
    });
});
