import { describe, expect, it } from "vitest";

import { extractCdnDomain, parseQiniuBlobIoSeries } from "../cdn-traffic";

describe("cdn traffic helpers", () => {
    it("extracts hostname from public base urls", () => {
        expect(extractCdnDomain("https://cdn.example.com/path")).toBe("cdn.example.com");
        expect(extractCdnDomain("cdn.example.com")).toBe("cdn.example.com");
        expect(extractCdnDomain("")).toBe("");
    });

    it("parses Qiniu blob_io flow points", () => {
        expect(
            parseQiniuBlobIoSeries(
                [{ time: "2026-12-18T10:00:00+08:00", values: { flow: 2048 } }, { time: "2026-12-18T11:00:00+08:00", values: { flow: 1024 } }],
                "hour",
            ),
        ).toEqual([
            { time: "2026-12-18 10:00", bytes: 2048 },
            { time: "2026-12-18 11:00", bytes: 1024 },
        ]);
    });
});
