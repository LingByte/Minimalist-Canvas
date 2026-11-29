import { describe, expect, it } from "vitest";

import { isImeComposing, isPlainEnterKey } from "./keyboard-event";

describe("keyboard-event", () => {
    it("detects IME composition via flags and keyCode 229", () => {
        expect(isImeComposing({ isComposing: true })).toBe(true);
        expect(isImeComposing({ keyCode: 229 })).toBe(true);
        expect(isImeComposing({ nativeEvent: { which: 229 } })).toBe(true);
        expect(isImeComposing({ key: "Enter" })).toBe(false);
    });

    it("only treats unmodified Enter as plain submit", () => {
        expect(isPlainEnterKey({ key: "Enter" })).toBe(true);
        expect(isPlainEnterKey({ key: "Enter", shiftKey: true })).toBe(false);
        expect(isPlainEnterKey({ key: "Enter", metaKey: true })).toBe(false);
        expect(isPlainEnterKey({ key: "Enter", isComposing: true })).toBe(false);
        expect(isPlainEnterKey({ key: "a" })).toBe(false);
    });
});
