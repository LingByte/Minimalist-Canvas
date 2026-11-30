import { describe, expect, it } from "vitest";

import { formatUpdaterError, isMissingPlatformError } from "./app-updater";

describe("formatUpdaterError", () => {
    it("reads Error / string / object message fields", () => {
        expect(formatUpdaterError(new Error("boom"), "fallback")).toBe("boom");
        expect(formatUpdaterError("plain fail", "fallback")).toBe("plain fail");
        expect(formatUpdaterError({ message: "obj fail" }, "fallback")).toBe("obj fail");
        expect(formatUpdaterError({ error: "nested" }, "fallback")).toBe("nested");
        expect(formatUpdaterError({}, "fallback")).toBe("fallback");
    });

    it("detects missing platform packages", () => {
        expect(
            isMissingPlatformError(
                "None of the fallback platforms were found in the response `platforms`"
            )
        ).toBe(true);
        expect(isMissingPlatformError("network timeout")).toBe(false);
    });
});
