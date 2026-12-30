import { describe, expect, it } from "vitest";

import {
    segmentVideoPrompt,
    shotImageReferences,
    shotReferences,
    snapshotShotReferenceIds,
} from "./prompts";
import type { ProductionAsset, ProductionShot } from "./types";

function asset(partial: Partial<ProductionAsset> & Pick<ProductionAsset, "id" | "kind" | "name">): ProductionAsset {
    return {
        prompt: `${partial.name} prompt`,
        candidates: [],
        ...partial,
    };
}

function shot(partial: Partial<ProductionShot> = {}): ProductionShot {
    return {
        id: "shot-1",
        episode: 1,
        scene: "1-1 日 内 出租屋",
        characters: ["林昊"],
        props: ["旧钥匙"],
        prompt: "林昊推开门。/",
        subtitle: "",
        duration: 15,
        takes: [],
        trimIn: 0,
        include: true,
        ...partial,
    };
}

const claire = asset({ id: "c1", kind: "character", name: "林昊" });
const room = asset({ id: "s1", kind: "scene", name: "出租屋" });
const key = asset({ id: "p1", kind: "prop", name: "旧钥匙" });
const drawnClaire = asset({
    id: "c2",
    kind: "character",
    name: "苏晚",
    imageUrl: "https://cdn/su.png",
    candidates: ["https://cdn/su.png"],
});

describe("shotReferences", () => {
    it("binds named characters, scenes, and props even when no plate has been drawn", () => {
        const current = shot();
        const refs = shotReferences([current], [claire, room, key]);
        expect(refs.map((item) => item.id)).toEqual(["s1", "c1", "p1"]);
        expect(shotImageReferences([current], [claire, room, key])).toEqual([]);
        expect(snapshotShotReferenceIds(current, [claire, room, key])).toEqual(["s1", "c1", "p1"]);
    });

    it("keeps saved image-less ids and still lists later drawn plates in video order", () => {
        const current = shot({
            characters: ["林昊", "苏晚"],
            referenceAssetIds: ["c1", "s1"],
        });
        const refs = shotReferences([current], [claire, drawnClaire, room, key]);
        expect(refs.map((item) => item.id)).toEqual(["c1", "s1", "c2", "p1"]);
        expect(shotImageReferences([current], [claire, drawnClaire, room, key]).map((item) => item.id)).toEqual(["c2"]);
    });

    it("keeps a manually edited reference list instead of auto-adding the rest of the cast", () => {
        const current = shot({
            characters: ["林昊", "苏晚"],
            referenceAssetIds: ["c1"],
            referenceManual: true,
        });
        expect(shotReferences([current], [claire, drawnClaire, room, key]).map((item) => item.id)).toEqual(["c1"]);
    });
});

describe("segmentVideoPrompt", () => {
    it("only cites 图N for bound assets that actually have a sheet", () => {
        const prompt = segmentVideoPrompt({
            shots: [
                shot({
                    characters: ["林昊", "苏晚"],
                    prompt: "苏晚（平静）：{站住}/\n林昊（推门）：{谁}/",
                }),
            ],
            references: [room, claire, drawnClaire, key],
            assets: [room, claire, drawnClaire, key],
            style: "写实",
            rules: "规则",
            background: "",
            aspect: "9:16",
        });
        expect(prompt).toContain("图1：苏晚");
        expect(prompt).toContain("图1（苏晚）");
        expect(prompt).not.toContain("图2");
        expect(prompt).toContain("本段未绑图角色：林昊——林昊 prompt");
        expect(prompt).toContain("本段未绑图道具：旧钥匙——旧钥匙 prompt");
    });
});
