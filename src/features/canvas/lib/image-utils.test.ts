import { describe, expect, it } from "vitest";

import { formatBytes, getDataUrlByteSize } from "./image-utils";

describe("image-utils", () => {
    it("formats byte sizes", () => {
        expect(formatBytes(0)).toBe("");
        expect(formatBytes(512)).toBe("512 B");
        expect(formatBytes(2048)).toBe("2.0 KB");
        expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
    });

    it("estimates data-url payload bytes from base64", () => {
        // "QQ==" -> "A" (1 byte)
        expect(getDataUrlByteSize("data:text/plain;base64,QQ==")).toBe(1);
        expect(getDataUrlByteSize("not-a-data-url")).toBe(0);
    });
});
