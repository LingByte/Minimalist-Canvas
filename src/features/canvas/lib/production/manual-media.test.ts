import { describe, expect, it } from "vitest";

import { resolvedAssetImageUrl } from "./asset-variants";
import {
    applyUploadedPlate,
    createUploadedProductionAsset,
    isProductionImageFile,
    uniqueProductionAssetName,
} from "./manual-media";
import { DEFAULT_STYLE } from "./prompts";

describe("manual production media", () => {
    it("accepts image files even when the browser leaves type empty", () => {
        expect(isProductionImageFile({ name: "clara.png", type: "" })).toBe(true);
        expect(isProductionImageFile({ name: "notes.txt", type: "text/plain" })).toBe(false);
    });

    it("creates a named asset from an uploaded plate and can attach it to an existing character", () => {
        expect(uniqueProductionAssetName("CLARA", ["CLARA"])).toBe("CLARA (2)");
        const created = createUploadedProductionAsset({
            kind: "character",
            name: "CLARA HAYES",
            image: { url: "blob:clara", storageKey: "image:clara" },
            style: DEFAULT_STYLE,
        });
        expect(created.name).toBe("CLARA HAYES");
        expect(resolvedAssetImageUrl(created)).toBe("blob:clara");

        const updated = applyUploadedPlate(created, { url: "blob:clara-2", storageKey: "image:clara-2" });
        expect(resolvedAssetImageUrl(updated)).toBe("blob:clara-2");
        expect(updated.adoptedStorageKey).toBe("image:clara-2");
    });
});
