import { describe, expect, it } from "vitest";

import { parseJsonReply } from "./parse-json";

describe("parseJsonReply", () => {
    it("parses fenced and bare JSON", () => {
        expect(parseJsonReply('{"a":1}')).toEqual({ a: 1 });
        expect(parseJsonReply("```json\n[1,2]\n```")).toEqual([1, 2]);
        expect(parseJsonReply('note\n[{"scene":"1-1 日 内 家"}]\nok')).toEqual([{ scene: "1-1 日 内 家" }]);
    });
});
