import { describe, expect, it } from "vitest";

import { parseChangelog } from "./release";

const CHANGELOG = [
    "# CHANGELOG",
    "",
    "## Unreleased",
    "",
    "## v0.1.21 - 2026-12-04",
    "",
    "+ [新增] 剧本库与制作台。",
    "+ [修复] 刷新后工具卡不再卡在「进行中」。",
    "",
    "## v0.1.20 - 2026-11-30",
    "",
    "+ [调整] 首页入口改为「进入工作台」。",
    "",
].join("\n");

describe("parseChangelog", () => {
    it("splits version from date and keeps item types", () => {
        expect(parseChangelog(CHANGELOG)).toEqual([
            {
                version: "v0.1.21",
                date: "2026-12-04",
                items: [
                    { type: "新增", content: "剧本库与制作台。" },
                    { type: "修复", content: "刷新后工具卡不再卡在「进行中」。" },
                ],
            },
            { version: "v0.1.20", date: "2026-11-30", items: [{ type: "调整", content: "首页入口改为「进入工作台」。" }] },
        ]);
    });

    it("parses a CRLF checkout (core.autocrlf=true) identically to LF", () => {
        expect(parseChangelog(CHANGELOG.replace(/\n/g, "\r\n"))).toEqual(parseChangelog(CHANGELOG));
    });
});
