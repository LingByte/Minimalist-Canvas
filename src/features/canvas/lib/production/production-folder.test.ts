import { describe, expect, it } from "vitest";

import { createEmptyProductionState } from "./defaults";
import { buildProductionFolderFiles, productionFolderName } from "./production-folder";

describe("production folder tree", () => {
    it("writes named asset and storyboard files that can be opened in a folder", () => {
        const files = buildProductionFolderFiles({
            scriptId: "script-1",
            title: "山路",
            scriptContent: "第1集\n山路",
            state: createEmptyProductionState({
                assets: [
                    {
                        id: "a1",
                        kind: "character",
                        name: "CLARA HAYES",
                        prompt: "角色设定图：CLARA HAYES",
                        candidates: ["image:clara"],
                        imageUrl: "image:clara",
                        imageStorageKey: "image:clara",
                    },
                ],
                shots: [
                    {
                        id: "s1",
                        episode: 1,
                        scene: "1-1 日 外 山路",
                        characters: ["CLARA HAYES"],
                        prompt: "CLARA HAYES蹲下采药。/",
                        subtitle: "",
                        duration: 30,
                        takes: [{ url: "", storageKey: "video:take1" }],
                        trimIn: 0,
                        include: true,
                    },
                ],
            }),
        });
        const paths = files.map((file) => file.path);
        expect(paths).toContain("说明.txt");
        expect(paths).toContain("剧本.txt");
        expect(paths).toContain("资产/人物/CLARA HAYES/设定.txt");
        expect(paths).toContain("资产/人物/CLARA HAYES/服装A.png");
        expect(paths).toContain("分镜/第01集/01-1-1 日 外 山路.md");
        expect(files.find((file) => file.path.endsWith(".md") && file.kind === "text")?.content).toContain("蹲下采药");
        expect(files.some((file) => file.kind === "media" && file.storageKey === "video:take1")).toBe(true);
    });

    it("leaves a note when no shots have been planned", () => {
        const files = buildProductionFolderFiles({
            scriptId: "script-1",
            title: "山路",
            scriptContent: "",
            state: createEmptyProductionState(),
        });
        expect(files.map((file) => file.path)).toContain("分镜/尚未规划.txt");
    });

    it("names the folder after the script title so it can be found in Finder", () => {
        expect(productionFolderName("_pSGSD3Tzopm", 'Forced to Take My Sister\'s "Bankrupt" Fiancé')).toBe(
            "Forced to Take My Sister's _Bankrupt_ Fiancé (_pSGSD3Tzopm)",
        );
    });
});
