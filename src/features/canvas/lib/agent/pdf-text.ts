/** CJK character maps (copied by rsbuild) for PDFs whose fonts carry no embedded Unicode mapping. */
class BundledCMapFactory {
    async fetch({ kind, filename }: { kind: string; filename: string }) {
        if (kind !== "cMapUrl") throw new Error(`Unavailable PDF resource: ${filename}`);
        const response = await fetch(`/pdfjs/cmaps/${encodeURIComponent(filename)}`);
        if (!response.ok) throw new Error(`Failed to load PDF resource: ${filename}`);
        return new Uint8Array(await response.arrayBuffer());
    }
}

// Some PDF exporters emit look-alike radical code points, which break keyword search.
const RADICALS: Record<string, string> = { "⻅": "见", "⻆": "角", "⻋": "车", "⻓": "长", "⻔": "门", "⻛": "风", "⻜": "飞", "⻢": "马", "⻥": "鱼", "⻦": "鸟", "⻨": "麦", "⻩": "黄", "⻬": "齐", "⻮": "齿", "⻰": "龙", "⻳": "龟", "⻚": "页", "⻉": "贝" };

function normalizeRadicals(text: string) {
    return text.replace(/[⺀-⿟]/g, (char) => RADICALS[char] ?? char.normalize("NFKC"));
}

export async function extractPdfText(bytes: Uint8Array, maxChars: number): Promise<string> {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    // Registers globalThis.pdfjsWorker, so parsing runs in-page without a separate worker file.
    await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
    const task = pdfjs.getDocument({
        data: bytes.slice(),
        verbosity: 0,
        cMapUrl: "cmaps/",
        cMapPacked: true,
        useWorkerFetch: false,
        BinaryDataFactory: BundledCMapFactory,
        useWasm: false,
        disableFontFace: true,
        isOffscreenCanvasSupported: false,
    });
    try {
        const pdf = await task.promise;
        const pages: string[] = [];
        let total = 0;
        for (let n = 1; n <= pdf.numPages && total <= maxChars; n += 1) {
            const page = await pdf.getPage(n);
            const { items } = await page.getTextContent();
            let text = "";
            for (const item of items) {
                if (!("str" in item)) continue;
                text += item.str;
                if (item.hasEOL) text += "\n";
            }
            page.cleanup();
            text = normalizeRadicals(text).trim();
            if (!text) continue;
            pages.push(text);
            total += text.length;
        }
        return pages.join("\n\n");
    } finally {
        await task.destroy();
    }
}
