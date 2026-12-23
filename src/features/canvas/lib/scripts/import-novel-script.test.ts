import { describe, expect, it } from "vitest";

import {
    defaultAdaptEpisodes,
    isNovelDumpContent,
    looksLikeScreenplay,
    migrateFanqieRecord,
    plannedAdaptEpisodes,
    workspaceFromNovelAdapt,
} from "./import-novel-script";
import { hasAdaptOutline } from "./generate-script";
import type { ScriptRecord } from "./types";

function fanqie(partial: Partial<ScriptRecord> & Pick<ScriptRecord, "content">): ScriptRecord {
    return {
        id: "s1",
        title: "试读",
        source: "fanqie",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        ...partial,
    };
}

describe("import-novel-script", () => {
    it("recognizes screenplay marks and novel dumps", () => {
        expect(looksLikeScreenplay("第1集 开场\n△ 天亮\n人物：甲")).toBe(true);
        expect(isNovelDumpContent("第1集 简介\n\n书名：试读\n\n第2集 第1章 开端\n\n正文")).toBe(true);
        expect(isNovelDumpContent("# 第一章 开端\n\n甲走进教室。")).toBe(true);
        expect(isNovelDumpContent("第1集 开场\n△ 天亮\n人物：甲\n\n第2集 收束\n△ 灯灭")).toBe(false);
    });

    it("creates an adaptation workspace instead of mapping chapters to episodes", () => {
        const workspace = workspaceFromNovelAdapt(
            {
                title: "从宿舍逃杀开始",
                author: "甲",
                synopsis: "楚玄拼尽全力。",
                excerpt: "【抽样正文】楚玄拼尽全力。",
                toc: ["第1章 开端"],
                totalChapters: 1,
            },
            "/books/a",
            { episodeLength: "medium", genre: "悬疑", adaptationMode: "core" },
        );
        expect(workspace.writingMode).toBe("adapt");
        expect(workspace.episodes).toBe(40);
        expect(workspace.outline).toBe("楚玄拼尽全力。");
        expect(workspace.referenceExcerpt).toContain("抽样正文");
        expect(workspace.skillNames).toEqual(["novel-outline", "novel-characters", "novel-script"]);
        expect(defaultAdaptEpisodes("long")).toBe(60);
        expect(plannedAdaptEpisodes(977, "long")).toBe(60);
    });

    it("migrates imported novel chapter dumps into an empty adaptation script", () => {
        const migrated = migrateFanqieRecord(
            fanqie({
                content: "第1集 简介\n\n书名：试读\n\n第2集 第一卷：白天与黑夜\n\n第3集 第1章 开端\n\n正文",
                workspace: { episodes: 977, referenceBookPath: "/books/a" },
            }),
        );
        expect(migrated.content).toBe("");
        expect(migrated.workspace?.writingMode).toBe("adapt");
        expect(migrated.workspace?.episodes).toBe(60);
        expect(migrated.workspace?.outline).toContain("书名：试读");
        expect(migrated.workspace?.referenceExcerpt).toContain("第1章 开端");
        expect(hasAdaptOutline(migrated.workspace?.outline)).toBe(false);
        expect(hasAdaptOutline("## 分集大纲\n### 第1集 开端")).toBe(true);
    });

    it("keeps an already written screenplay", () => {
        const content = "第1集 开场\n△ 天亮\n人物：甲\n甲：走。\n\n第2集 收束\n△ 灯灭\n人物：甲";
        const migrated = migrateFanqieRecord(fanqie({ content, workspace: { writingMode: "adapt" } }));
        expect(migrated.content).toBe(content);
        expect(migrated.workspace?.writingMode).toBe("adapt");
    });
});
