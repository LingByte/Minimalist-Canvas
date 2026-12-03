import { beforeEach, describe, expect, it, vi } from "vitest";

const memory = new Map<string, unknown>();

vi.mock("@canvas/services/fs-store", () => ({
    kvStore: () => ({
        getItem: async <T>(key: string) => (memory.has(key) ? (memory.get(key) as T) : null),
        setItem: async <T>(key: string, value: T) => {
            memory.set(key, value);
            return value;
        },
        removeItem: async (key: string) => {
            memory.delete(key);
        },
    }),
}));

import { createScript, deleteScript, getScript, listScripts, updateScript } from "./script-repository";

describe("script-repository", () => {
    beforeEach(() => {
        memory.clear();
    });

    it("creates, lists, updates, and deletes scripts", async () => {
        const created = await createScript({ title: " Pilot ", source: "blank", content: "INT. ROOM" });
        expect(created.id).toBeTruthy();
        expect(created.title).toBe("Pilot");
        expect(created.source).toBe("blank");

        const listed = await listScripts();
        expect(listed).toHaveLength(1);
        expect(listed[0]?.id).toBe(created.id);

        const updated = await updateScript(created.id, { content: "EXT. STREET", title: "Final" });
        expect(updated.content).toBe("EXT. STREET");
        expect(updated.title).toBe("Final");
        expect(updated.updatedAt >= created.updatedAt).toBe(true);

        expect(await getScript(created.id)).toMatchObject({ title: "Final", content: "EXT. STREET" });

        await deleteScript(created.id);
        expect(await listScripts()).toEqual([]);
        expect(await getScript(created.id)).toBeNull();
    });

    it("keeps fanqie workspace metadata on create", async () => {
        const record = await createScript({
            title: "From novel",
            source: "fanqie",
            content: "# ch1",
            workspace: { referenceBookId: "/books/a", referenceBookTitle: "A" },
        });
        expect(record.workspace?.referenceBookId).toBe("/books/a");
        expect((await getScript(record.id))?.source).toBe("fanqie");
    });
});
