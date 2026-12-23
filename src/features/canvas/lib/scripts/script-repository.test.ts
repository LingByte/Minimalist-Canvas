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
            content: "",
            workspace: {
                writingMode: "adapt",
                episodes: 60,
                referenceBookId: "/books/a",
                referenceBookTitle: "A",
            },
        });
        expect(record.workspace?.referenceBookId).toBe("/books/a");
        expect(record.workspace?.writingMode).toBe("adapt");
        expect((await getScript(record.id))?.source).toBe("fanqie");
    });

    it("migrates imported novel chapters into an adaptation workspace", async () => {
        const record = await createScript({
            title: "From novel",
            source: "fanqie",
            content: "# 第一章\n\n甲出场\n\n# 第二章\n\n乙出场",
        });
        expect(record.content).toBe("");
        expect(record.workspace?.writingMode).toBe("adapt");
        expect(record.workspace?.referenceExcerpt).toContain("甲出场");
        expect((await getScript(record.id))?.content).toBe("");
    });

    it("does not keep novel synopsis or volume titles as episode body", async () => {
        const record = await createScript({
            title: "From novel",
            source: "fanqie",
            content: "第1集 简介\n\n书名：试读\n\n第2集 第一卷：白天与黑夜\n\n第3集 第1章 开端\n\n正文",
            workspace: { episodes: 977 },
        });
        expect(record.content).toBe("");
        expect(record.workspace?.episodes).toBe(60);
        expect(record.workspace?.outline).toContain("书名：试读");
        expect(record.workspace?.writingMode).toBe("adapt");
    });
});
