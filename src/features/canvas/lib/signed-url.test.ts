import { afterEach, describe, expect, it, vi } from "vitest";

import { isEphemeralUpstreamMediaUrl, isSignedUrlExpired, isUnstableMediaUrl, signedUrlExpiresAtMs } from "./signed-url";

describe("signed-url", () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it("parses generic expires query as epoch seconds", () => {
        expect(signedUrlExpiresAtMs("https://cdn.example.com/a.mp4?expires=1700000000")).toBe(1700000000_000);
    });

    it("detects expired signed urls with skew", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2024-01-01T00:00:00Z"));
        const expired = "https://cdn.example.com/a.mp4?expires=1700000000"; // 2023-11-14
        expect(isSignedUrlExpired(expired)).toBe(true);
        const future = "https://cdn.example.com/a.mp4?expires=2000000000";
        expect(isSignedUrlExpired(future)).toBe(false);
    });

    it("flags ephemeral upstream hosts and tos paths", () => {
        expect(isEphemeralUpstreamMediaUrl("https://foo.douyin.com/x")).toBe(true);
        expect(isEphemeralUpstreamMediaUrl("https://example.com/tos-cn/object")).toBe(true);
        expect(isEphemeralUpstreamMediaUrl("https://cdn.example.com/stable.mp4")).toBe(false);
    });

    it("treats non-http schemes as unstable", () => {
        expect(isUnstableMediaUrl("asset://local/file")).toBe(true);
        expect(isUnstableMediaUrl("blob:http://localhost/1")).toBe(false);
        expect(isUnstableMediaUrl("data:image/png;base64,xx")).toBe(false);
    });
});
