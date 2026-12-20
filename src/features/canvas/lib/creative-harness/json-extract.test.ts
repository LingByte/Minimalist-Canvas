import { describe, expect, it } from "vitest";

import { extractJson, parseJsonObject } from "./json-extract";

describe("json-extract", () => {
    it("strips closed <think> blocks before locating the payload", () => {
        expect(extractJson('<think>maybe {"a":1}</think>\n{"a":2}')).toBe('{"a":2}');
        expect(parseJsonObject<{ a: number }>("<THINK>{\"a\":1}</THINK>\n```json\n{\"a\":2}\n```")).toEqual({ a: 2 });
    });

    it("still finds a balanced span when <think> is never closed", () => {
        expect(extractJson('<think>reasoning {"a":1} ongoing\n{"a":2}')).toBe('{"a":1}');
    });

    it("returns the raw text for a truncated payload so the caller can tell it apart", () => {
        expect(extractJson('{"outlineMd":"# 大纲')).toBe('{"outlineMd":"# 大纲');
        expect(parseJsonObject('{"outlineMd":"# 大纲')).toBe(null);
    });
});
