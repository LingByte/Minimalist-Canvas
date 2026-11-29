import { describe, expect, it } from "vitest";

import { createZip, readZip } from "./zip";

describe("zip", () => {
    it("round-trips text entries", async () => {
        const zip = await createZip([
            { name: "projects.json", data: JSON.stringify({ ok: true }) },
            { name: "readme.txt", data: "hello" },
        ]);
        expect(zip.type).toContain("zip");
        const entries = await readZip(zip);
        expect(await entries.get("projects.json")?.text()).toBe('{"ok":true}');
        expect(await entries.get("readme.txt")?.text()).toBe("hello");
    });
});
