import { describe, expect, it } from "vitest";

import { includedShotTakes } from "./assemble-export";
import type { ProductionShot } from "./types";

function shot(partial: Partial<ProductionShot> & Pick<ProductionShot, "id">): ProductionShot {
    return {
        episode: 1,
        scene: "场",
        characters: [],
        prompt: "",
        subtitle: "",
        duration: 15,
        takes: [],
        trimIn: 0,
        include: true,
        ...partial,
    };
}

describe("assemble-export", () => {
    it("keeps included shots with a picked take in order", () => {
        const shots = [
            shot({
                id: "a",
                include: true,
                takes: [{ url: "https://example.com/a.mp4", storageKey: "" }],
            }),
            shot({
                id: "b",
                include: false,
                takes: [{ url: "https://example.com/b.mp4", storageKey: "" }],
            }),
            shot({
                id: "c",
                include: true,
                picked: 1,
                takes: [
                    { url: "https://example.com/c0.mp4", storageKey: "" },
                    { url: "https://example.com/c1.mp4", storageKey: "" },
                ],
            }),
        ];
        const included = includedShotTakes(shots);
        expect(included.map((item) => item.shot.id)).toEqual(["a", "c"]);
        expect(included[1]?.take.url).toBe("https://example.com/c1.mp4");
    });
});
