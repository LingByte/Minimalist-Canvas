import { strToU8, zipSync } from "fflate";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { buildAgentDocumentContext, readAttachment, saveAgentDocument } from "@canvas/lib/agent/agent-documents";
import { detectCanvasActionIntent, runBuiltinAgentHarness } from "@canvas/lib/agent/builtin-agent-harness";
import { extractDocumentText } from "@canvas/lib/agent/document-text";
import { requestBuiltinAgentChatTurn } from "@canvas/services/api/builtin-agent-chat";
import type { AgentAttachment } from "@canvas/stores/use-agent-store";
import type { AiConfig } from "@canvas/stores/use-config-store";

vi.mock("@canvas/services/api/builtin-agent-chat", () => ({ requestBuiltinAgentChatTurn: vi.fn() }));
vi.mock("@canvas/services/fs-store", async (original) => {
    const store = new Map<string, unknown>();
    return {
        ...(await original<typeof import("@canvas/services/fs-store")>()),
        kvStore: () => ({
            getItem: async (key: string) => store.get(key) ?? null,
            setItem: async (key: string, value: unknown) => store.set(key, value),
            removeItem: async (key: string) => void store.delete(key),
        }),
    };
});

const zip = (files: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(files).map(([path, body]) => [path, strToU8(body)])));
const para = (text: string) => `<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="10"/></w:tabs></w:pPr><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

function pdf(stream: string) {
    const objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ];
    let body = "%PDF-1.4\n";
    const offsets = objects.map((object, index) => {
        const offset = body.length;
        body += `${index + 1} 0 obj\n${object}\nendobj\n`;
        return offset;
    });
    const xref = body.length;
    body += `xref\n0 6\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`;
    body += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    return strToU8(body);
}

describe("extractDocumentText", () => {
    it("reads docx paragraphs and tables, skipping deleted and fallback text", async () => {
        const body = `${para("第一集 &amp; 开场")}<w:p><w:del><w:r><w:delText>删掉</w:delText></w:r></w:del><w:r><w:t>A</w:t><w:tab/><w:t>B</w:t></w:r><mc:Fallback>${para("dup")}</mc:Fallback></w:p><w:tbl><w:tr><w:tc>${para("角色")}</w:tc><w:tc>${para("Jack")}</w:tc></w:tr></w:tbl>`;
        const file = zip({ "word/document.xml": `<w:document><w:body>${body}</w:body></w:document>` });
        expect(await extractDocumentText("剧本.DOCX", file)).toBe("第一集 & 开场\nA\tB\n角色\tJack");
    });

    it("reads xlsx, pptx and epub", async () => {
        const xlsx = zip({
            "xl/workbook.xml": '<workbook><sheets><sheet name="人物" r:id="rId1"/></sheets></workbook>',
            "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
            "xl/sharedStrings.xml": "<sst><si><t>名字</t><rPh><t>x</t></rPh></si></sst>",
            "xl/worksheets/sheet1.xml": '<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="C1"><v>20</v></c></row></sheetData></worksheet>',
        });
        expect(await extractDocumentText("a.xlsx", xlsx)).toBe("[人物]\n名字\t\t20");
        const pptx = zip({ "ppt/slides/slide10.xml": "<p:sld><a:p><a:r><a:t>ten</a:t></a:r></a:p></p:sld>", "ppt/slides/slide2.xml": "<p:sld><a:p><a:r><a:t>two</a:t></a:r></a:p></p:sld>" });
        expect(await extractDocumentText("a.pptx", pptx)).toBe("[Slide 1]\ntwo\n\n[Slide 2]\nten");
        const epub = zip({
            "META-INF/container.xml": '<container><rootfile full-path="OEBPS/c.opf"/></container>',
            "OEBPS/c.opf": '<package><manifest><item id="a" href="a.xhtml"/></manifest><spine><itemref idref="a"/></spine></package>',
            "OEBPS/a.xhtml": "<html><head><title>t</title></head><body><h1>第一章</h1><p>正文</p></body></html>",
        });
        expect(await extractDocumentText("a.epub", epub)).toBe("第一章\n正文");
    });

    it("decodes GBK text and rtf", async () => {
        expect(await extractDocumentText("a.txt", new Uint8Array([0xc4, 0xe3, 0xba, 0xc3]))).toBe("你好");
        expect(await extractDocumentText("a.rtf", strToU8("{\\rtf1\\ansicpg936{\\fonttbl{\\f0 X;}}\\'c4\\'e3\\u22909?\\par end}"))).toBe("你好\nend");
    });

    it("reads pdf text and flags scans", async () => {
        expect(await extractDocumentText("a.pdf", pdf("BT /F1 12 Tf 20 200 Td (Hello script) Tj ET"))).toBe("Hello script");
        await expect(extractDocumentText("a.pdf", pdf(""))).rejects.toMatchObject({ code: "emptyPdf" });
    });

    it("explains unreadable files", async () => {
        const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]);
        await expect(extractDocumentText("a.doc", ole)).rejects.toMatchObject({ code: "legacy", suggestion: "docx" });
        await expect(extractDocumentText("a.docx", ole)).rejects.toMatchObject({ code: "encrypted" });
        await expect(extractDocumentText("a.docx", strToU8("nope"))).rejects.toMatchObject({ code: "corrupt" });
        await expect(extractDocumentText("a.zip", ole)).rejects.toMatchObject({ code: "unsupported" });
        await expect(extractDocumentText("a.txt", strToU8("  "))).rejects.toMatchObject({ code: "empty" });
    });
});

async function attach(id: string, text: string): Promise<AgentAttachment> {
    await saveAgentDocument(id, text);
    return { id, name: `${id}.docx`, type: "application/octet-stream", size: 1, width: 0, height: 0, url: "", dataUrl: "", documentChars: text.length };
}

describe("agent document context", () => {
    it("pages through long documents and dedupes retries", async () => {
        const long = await attach("long", `${"剧情推进。\n".repeat(12000)}最终反转`);
        const context = await buildAgentDocumentContext([[long], [long]]);
        expect(context.blocks[0]).toBe("");
        expect(context.hasPartial).toBe(true);
        const first = readAttachment(context, { id: "doc1" });
        expect(first).toMatchObject({ ok: true, offset: context.documents[0].inlineEnd });
        const found = readAttachment(context, { query: "最终反转" });
        expect(found).toMatchObject({ ok: true, matches: [{ excerpt: expect.stringContaining("最终反转") }] });
    });

    it("recovers documents uploaded before local parsing", async () => {
        vi.stubGlobal("fetch", vi.fn(async () => new Response("旧附件内容")));
        const context = await buildAgentDocumentContext([[{ id: "old", name: "old.txt", url: "https://cdn.test/old.txt" }]]);
        vi.unstubAllGlobals();
        expect(context.blocks[0]).toContain("旧附件内容");
    });
});

describe("harness with documents", () => {
    const chat = vi.mocked(requestBuiltinAgentChatTurn);
    const run = (options: Partial<Parameters<typeof runBuiltinAgentHarness>[0]>) =>
        runBuiltinAgentHarness({
            config: {} as AiConfig,
            history: [],
            userText: "告诉我这个剧本讲了什么",
            canvasContext: null,
            navigate: vi.fn(),
            handlers: { onAssistantDelta: vi.fn(), onAssistantFinalize: vi.fn(), onToolStart: vi.fn(), onToolFinish: vi.fn() },
            ...options,
        });
    beforeEach(() => chat.mockReset());

    it("sends document text and does not force tools", async () => {
        chat.mockResolvedValue({ content: "讲了一个故事", toolCalls: [] });
        await run({ attachments: [await attach("s1", "Jack enters.")] });
        const [, messages, , , options] = chat.mock.calls[0];
        expect(messages[1].content).toContain("Jack enters.");
        expect(options?.toolChoice).toBe("auto");
        expect(chat).toHaveBeenCalledTimes(1);
    });

    it("keeps earlier documents and handles invented read tools", async () => {
        chat.mockResolvedValueOnce({ content: "", toolCalls: [{ id: "1", name: "read_file", arguments: '{"path":"s2.docx"}' }, { id: "2", name: "made_up", arguments: "{}" }] }).mockResolvedValueOnce({ content: "ok", toolCalls: [] });
        await run({ history: [{ role: "user", content: "看看", attachments: [await attach("s2", "Mary leaves.")] }] });
        const messages = chat.mock.calls[1][1];
        expect(messages[1].content).toContain("Mary leaves.");
        expect(messages[4].content).toContain('"ok":true');
        expect(messages[5].content).toContain("availableTools");
    });

    it("works the same in editor mode", async () => {
        chat.mockResolvedValue({ content: "好的", toolCalls: [] });
        await run({ workspaceMode: "editor", attachments: [await attach("s3", "Chapter one.")] });
        const [, messages, , , options] = chat.mock.calls[0];
        expect(messages[0].content).toContain("creative_execute sub-agents cannot see attachments");
        expect(messages[1].content).toContain("Chapter one.");
        expect(options?.toolChoice).toBe("auto");
    });

    it("still forces tools for canvas edits", () => {
        expect(detectCanvasActionIntent("告诉我这个剧本讲了什么")).toBe(false);
        expect(detectCanvasActionIntent("总结一下并创建一个节点")).toBe(true);
        expect(detectCanvasActionIntent("做一个分镜")).toBe(true);
    });
});
