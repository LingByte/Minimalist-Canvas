import { unzipSync } from "fflate";

export const MAX_DOCUMENT_BYTES = 50 * 1024 * 1024;
/** Upper bound on extracted text kept per document. */
export const MAX_DOCUMENT_CHARS = 3_000_000;
const MAX_UNZIPPED_BYTES = 200 * 1024 * 1024;

const PLAIN_EXTENSIONS = ["txt", "text", "md", "markdown", "json", "csv", "tsv", "srt", "vtt", "ass", "lrc", "fountain", "yaml", "yml", "xml", "log"];
const HTML_EXTENSIONS = ["html", "htm"];
const CONTAINER_EXTENSIONS = ["docx", "docm", "xlsx", "xlsm", "pptx", "odt", "epub", "rtf", "fdx", "pdf"];
const LEGACY_EXTENSIONS = new Map([["doc", "docx"], ["wps", "docx"], ["xls", "xlsx"], ["et", "xlsx"], ["ppt", "pptx"], ["dps", "pptx"]]);

const SUPPORTED = new Set([...PLAIN_EXTENSIONS, ...HTML_EXTENSIONS, ...CONTAINER_EXTENSIONS]);

/** Legacy Office types stay selectable so users get a hint on how to convert them. */
export const DOCUMENT_ACCEPT = [...SUPPORTED, ...LEGACY_EXTENSIONS.keys()].map((ext) => `.${ext}`).join(",");

export type DocumentErrorCode = "unsupported" | "legacy" | "tooLarge" | "empty" | "emptyPdf" | "encrypted" | "corrupt";

export class DocumentParseError extends Error {
    constructor(
        readonly code: DocumentErrorCode,
        readonly suggestion = "",
    ) {
        super(`document_${code}`);
    }
}

function extensionOf(name: string) {
    const match = /\.([a-z0-9]+)$/i.exec(name.trim());
    return match ? match[1].toLowerCase() : "";
}

export function isSupportedDocument(name: string) {
    return SUPPORTED.has(extensionOf(name));
}

/** Throws when the file cannot be parsed, before any bytes are read. */
export function assertParsableDocument(name: string, size: number) {
    const ext = extensionOf(name);
    if (!SUPPORTED.has(ext) && !LEGACY_EXTENSIONS.has(ext)) throw new DocumentParseError("unsupported");
    if (size > MAX_DOCUMENT_BYTES) throw new DocumentParseError("tooLarge");
}

export async function extractDocumentText(name: string, bytes: Uint8Array): Promise<string> {
    assertParsableDocument(name, bytes.byteLength);
    let ext = extensionOf(name);
    const modern = LEGACY_EXTENSIONS.get(ext);
    if (modern) {
        // Files are often mislabelled; trust the content over the extension.
        const head = new TextDecoder("latin1").decode(bytes.subarray(0, 512)).trimStart();
        if (isZip(bytes)) ext = modern;
        else if (head.startsWith("{\\rtf")) ext = "rtf";
        else if (/^<(!doctype html|html)/i.test(head)) ext = "html";
        else throw new DocumentParseError("legacy", modern);
    }
    let text: string;
    try {
        switch (ext) {
            case "docx":
            case "docm":
                text = docxText(bytes);
                break;
            case "xlsx":
            case "xlsm":
                text = xlsxText(bytes);
                break;
            case "pptx":
                text = pptxText(bytes);
                break;
            case "odt":
                text = odtText(bytes);
                break;
            case "epub":
                text = epubText(bytes);
                break;
            case "rtf":
                text = rtfText(bytes);
                break;
            case "fdx":
                text = fdxText(decodeText(bytes));
                break;
            case "html":
            case "htm":
                text = htmlText(decodeText(bytes));
                break;
            case "pdf": {
                const { extractPdfText } = await import("./pdf-text");
                text = await extractPdfText(bytes, MAX_DOCUMENT_CHARS);
                break;
            }
            default:
                text = decodeText(bytes);
                if (text.slice(0, 4000).includes("\u0000")) throw new DocumentParseError("corrupt");
        }
    } catch (error) {
        if (error instanceof DocumentParseError) throw error;
        if ((error as { name?: string })?.name === "PasswordException") throw new DocumentParseError("encrypted");
        throw new DocumentParseError("corrupt");
    }
    const clean = text
        .replace(/\r\n?/g, "\n")
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim()
        .slice(0, MAX_DOCUMENT_CHARS);
    if (!clean) throw new DocumentParseError(ext === "pdf" ? "emptyPdf" : "empty");
    return clean;
}

// --- encodings ---

function decodeText(bytes: Uint8Array): string {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
    try {
        return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
        // Chinese .txt / .csv exports are frequently GBK.
    }
    try {
        return new TextDecoder("gb18030", { fatal: true }).decode(bytes);
    } catch {
        return new TextDecoder("windows-1252").decode(bytes);
    }
}

// --- zip + xml ---

function isZip(bytes: Uint8Array) {
    return bytes[0] === 0x50 && bytes[1] === 0x4b;
}

function openZip(bytes: Uint8Array, wanted: (path: string) => boolean) {
    if (!isZip(bytes)) {
        // Password-protected OOXML files are wrapped in an OLE container.
        if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new DocumentParseError("encrypted");
        throw new DocumentParseError("corrupt");
    }
    let total = 0;
    const files = unzipSync(bytes, {
        filter: (file) => {
            if (!wanted(file.name)) return false;
            total += file.originalSize;
            if (total > MAX_UNZIPPED_BYTES) throw new DocumentParseError("tooLarge");
            return true;
        },
    });
    const decoder = new TextDecoder("utf-8");
    return {
        paths: Object.keys(files),
        read: (path: string) => (files[path] ? decoder.decode(files[path]) : ""),
    };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", middot: "·" };

function decodeEntities(text: string) {
    if (!text.includes("&")) return text;
    return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
        if (body[0] !== "#") return ENTITIES[body.toLowerCase()] ?? whole;
        const code = body[1].toLowerCase() === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    });
}

type XmlVisitor = {
    open?: (name: string, attrs: string, selfClosing: boolean, prefix: string) => void;
    close?: (name: string, prefix: string) => void;
    text?: (text: string) => void;
};

function walkXml(xml: string, visitor: XmlVisitor) {
    const token = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<[?!][^>]*>|<(\/?)([^\s/>]+)((?:"[^"]*"|'[^']*'|[^>"'])*)>|[^<]+/g;
    for (let match = token.exec(xml); match; match = token.exec(xml)) {
        const [whole, cdata, closing, qualified, attrs = ""] = match;
        if (cdata !== undefined) visitor.text?.(cdata);
        else if (whole[0] !== "<") visitor.text?.(decodeEntities(whole));
        else if (qualified) {
            const colon = qualified.indexOf(":");
            const prefix = colon < 0 ? "" : qualified.slice(0, colon);
            const name = qualified.slice(colon + 1);
            if (closing) visitor.close?.(name, prefix);
            else {
                const selfClosing = attrs.endsWith("/");
                visitor.open?.(name, attrs, selfClosing, prefix);
                if (selfClosing) visitor.close?.(name, prefix);
            }
        }
    }
}

function attr(attrs: string, name: string) {
    const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attrs);
    return match ? decodeEntities(match[1] ?? match[2]) : "";
}

function resolvePath(base: string, target: string) {
    const parts = target.startsWith("/") ? [] : base.split("/").filter(Boolean);
    for (const part of target.split("/")) {
        if (part === "..") parts.pop();
        else if (part && part !== ".") parts.push(part);
    }
    return parts.join("/");
}

function relationships(xml: string, base: string) {
    const map = new Map<string, string>();
    walkXml(xml, { open: (name, attrs) => name === "Relationship" && map.set(attr(attrs, "Id"), resolvePath(base, attr(attrs, "Target"))) });
    return map;
}

/** Collects DrawingML / WordprocessingML runs, flattening tables into one line per row. */
function ooxmlText(xml: string) {
    let out = "";
    let inText = false;
    let skip = 0;
    let tableDepth = 0;
    walkXml(xml, {
        open(name, attrs, selfClosing) {
            // mc:Fallback duplicates the content of mc:Choice.
            if (name === "Fallback") skip += 1;
            if (skip) return;
            if (name === "t") inText = !selfClosing;
            else if (name === "tab" && selfClosing && !attr(attrs, "w:val")) out += "\t";
            else if ((name === "br" || name === "cr") && selfClosing) out += tableDepth ? " " : "\n";
            else if (name === "noBreakHyphen") out += "-";
            else if (name === "tbl") tableDepth += 1;
        },
        close(name) {
            if (name === "Fallback") {
                skip -= 1;
                return;
            }
            if (skip) return;
            if (name === "t") inText = false;
            else if (name === "p") out += tableDepth ? " " : "\n";
            else if (name === "tc") out = `${out.trimEnd()}\t`;
            else if (name === "tr") out = `${out.trimEnd()}${tableDepth > 1 ? " " : "\n"}`;
            else if (name === "tbl") tableDepth -= 1;
        },
        text(text) {
            if (inText && !skip) out += text;
        },
    });
    return out;
}

function docxText(bytes: Uint8Array) {
    const zip = openZip(bytes, (path) => path === "word/document.xml");
    const xml = zip.read("word/document.xml");
    if (!xml) throw new DocumentParseError("corrupt");
    return ooxmlText(xml);
}

function byNumber(a: string, b: string) {
    return a.localeCompare(b, "en", { numeric: true });
}

function pptxText(bytes: Uint8Array) {
    const zip = openZip(bytes, (path) => /^ppt\/(slides\/slide\d+\.xml|presentation\.xml|_rels\/presentation\.xml\.rels)$/.test(path));
    const rels = relationships(zip.read("ppt/_rels/presentation.xml.rels"), "ppt");
    const ordered: string[] = [];
    walkXml(zip.read("ppt/presentation.xml"), {
        open: (name, attrs) => {
            const path = name === "sldId" ? rels.get(attr(attrs, "r:id")) : undefined;
            if (path) ordered.push(path);
        },
    });
    const slides = ordered.length ? ordered : zip.paths.filter((path) => path.startsWith("ppt/slides/")).sort(byNumber);
    return slides
        .map((path, index) => {
            const body = ooxmlText(zip.read(path)).replace(/\n{2,}/g, "\n").trim();
            return body ? `[Slide ${index + 1}]\n${body}` : "";
        })
        .filter(Boolean)
        .join("\n\n");
}

function columnIndex(ref: string) {
    let index = 0;
    for (const char of ref.toUpperCase()) {
        const code = char.charCodeAt(0);
        if (code < 65 || code > 90) break;
        index = index * 26 + (code - 64);
    }
    return index - 1;
}

function xlsxText(bytes: Uint8Array) {
    const zip = openZip(bytes, (path) => /^xl\/(sharedStrings\.xml|workbook\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/.test(path));
    const shared: string[] = [];
    let current = "";
    let inText = false;
    let phonetic = false;
    walkXml(zip.read("xl/sharedStrings.xml"), {
        open(name, _attrs, selfClosing) {
            if (name === "si") current = "";
            else if (name === "rPh") phonetic = true;
            else if (name === "t") inText = !selfClosing && !phonetic;
        },
        close(name) {
            if (name === "si") shared.push(current);
            else if (name === "rPh") phonetic = false;
            else if (name === "t") inText = false;
        },
        text(text) {
            if (inText) current += text;
        },
    });

    const rels = relationships(zip.read("xl/_rels/workbook.xml.rels"), "xl");
    const sheets: Array<{ name: string; path: string }> = [];
    walkXml(zip.read("xl/workbook.xml"), {
        open: (name, attrs) => {
            const path = name === "sheet" ? rels.get(attr(attrs, "r:id")) : undefined;
            if (path) sheets.push({ name: attr(attrs, "name"), path });
        },
    });
    if (!sheets.length) {
        for (const path of zip.paths.filter((item) => item.startsWith("xl/worksheets/")).sort(byNumber)) {
            sheets.push({ name: path.slice(14, -4), path });
        }
    }

    const sections: string[] = [];
    let total = 0;
    for (const sheet of sheets) {
        const rows: string[] = [];
        let cells: string[] = [];
        let type = "";
        let column = 0;
        let value = "";
        let capture = false;
        walkXml(zip.read(sheet.path), {
            open(name, attrs, selfClosing) {
                if (name === "row") cells = [];
                else if (name === "c") {
                    type = attr(attrs, "t");
                    const index = columnIndex(attr(attrs, "r"));
                    column = index >= 0 ? index : cells.length;
                    value = "";
                } else if (name === "v" || name === "t") capture = !selfClosing;
            },
            close(name) {
                if (name === "v" || name === "t") capture = false;
                else if (name === "c") {
                    const resolved = type === "s" ? (value ? shared[Number(value)] ?? "" : "") : type === "b" ? (value === "1" ? "TRUE" : "FALSE") : value;
                    const cell = resolved.replace(/\s*\n\s*/g, " ").trim();
                    while (cells.length < column) cells.push("");
                    cells[column] = cell;
                } else if (name === "row") {
                    const line = cells.join("\t").trimEnd();
                    if (line && total <= MAX_DOCUMENT_CHARS) {
                        rows.push(line);
                        total += line.length + 1;
                    }
                }
            },
            text(text) {
                if (capture) value += text;
            },
        });
        if (rows.length) sections.push(`[${sheet.name}]\n${rows.join("\n")}`);
        if (total > MAX_DOCUMENT_CHARS) break;
    }
    return sections.join("\n\n");
}

function odtText(bytes: Uint8Array) {
    const xml = openZip(bytes, (path) => path === "content.xml").read("content.xml");
    if (!xml) throw new DocumentParseError("corrupt");
    let out = "";
    let depth = 0;
    walkXml(xml, {
        open(name, attrs, selfClosing, prefix) {
            if (prefix !== "text") return;
            if ((name === "p" || name === "h") && !selfClosing) depth += 1;
            else if (name === "s") out += " ".repeat(Math.min(Number(attr(attrs, "text:c")) || 1, 100));
            else if (name === "tab") out += "\t";
            else if (name === "line-break") out += "\n";
        },
        close(name, prefix) {
            if (prefix === "text" && (name === "p" || name === "h")) {
                depth = Math.max(0, depth - 1);
                out += "\n";
            }
        },
        text(text) {
            if (depth) out += text;
        },
    });
    return out;
}

function epubText(bytes: Uint8Array) {
    const zip = openZip(bytes, (path) => /\.(xml|opf|x?html?)$/i.test(path));
    const opfPath = attr(zip.read("META-INF/container.xml"), "full-path");
    const opf = zip.read(opfPath);
    if (!opf) throw new DocumentParseError("corrupt");
    const base = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/")) : "";
    const manifest = new Map<string, string>();
    const spine: string[] = [];
    walkXml(opf, {
        open(name, attrs) {
            if (name === "item") {
                let href = attr(attrs, "href");
                try {
                    href = decodeURIComponent(href);
                } catch {
                    // Keep the raw href.
                }
                manifest.set(attr(attrs, "id"), resolvePath(base, href));
            } else if (name === "itemref") spine.push(attr(attrs, "idref"));
        },
    });
    return spine
        .map((id) => htmlText(zip.read(manifest.get(id) || "")))
        .filter(Boolean)
        .join("\n\n");
}

function htmlText(html: string) {
    return decodeEntities(
        html
            .replace(/<!--[\s\S]*?-->/g, "")
            .replace(/<(head|script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, "")
            .replace(/\s+/g, " ")
            .replace(/<br\s*\/?>/gi, "\n")
            .replace(/<\/(p|div|h[1-6]|li|tr|section|article|blockquote|pre|table)>/gi, "\n")
            .replace(/<\/t[dh]>/gi, "\t")
            .replace(/<[^>]+>/g, ""),
    )
        .replace(/ *\n */g, "\n")
        .trim();
}

function fdxText(xml: string) {
    const lines: string[] = [];
    let line: string | null = null;
    let inText = false;
    let inContent = false;
    walkXml(xml, {
        open(name, _attrs, selfClosing) {
            if (name === "Content") inContent = true;
            else if (inContent && name === "Paragraph") line = "";
            else if (name === "Text") inText = !selfClosing;
        },
        close(name) {
            if (name === "Content") inContent = false;
            else if (name === "Text") inText = false;
            else if (name === "Paragraph" && line !== null) {
                if (line.trim()) lines.push(line.trim());
                line = null;
            }
        },
        text(text) {
            if (inText && line !== null) line += text;
        },
    });
    return lines.join("\n");
}

// --- rtf ---

const RTF_CODEPAGES: Record<string, string> = { "936": "gbk", "950": "big5", "932": "shift_jis", "949": "euc-kr", "1251": "windows-1251", "65001": "utf-8" };
const RTF_SKIP = new Set(["fonttbl", "colortbl", "stylesheet", "info", "pict", "object", "header", "footer", "headerl", "headerr", "footerl", "footerr", "themedata", "datastore", "listtable", "listoverridetable", "generator", "fldinst"]);

function rtfText(bytes: Uint8Array) {
    const source = new TextDecoder("latin1").decode(bytes);
    let decoder = new TextDecoder("windows-1252");
    const stack: Array<{ skip: boolean; uc: number }> = [];
    let state = { skip: false, uc: 1 };
    let out = "";
    let pending: number[] = [];
    let drop = 0;
    const flush = () => {
        if (pending.length) out += decoder.decode(new Uint8Array(pending));
        pending = [];
    };
    const emit = (text: string) => {
        flush();
        if (!state.skip) out += text;
    };
    const token = /\\'([0-9a-fA-F]{2})|\\([a-zA-Z]+)(-?\d+)? ?|\\([\s\S])|([{}])|([^\\{}]+)/g;
    for (let match = token.exec(source); match; match = token.exec(source)) {
        const [, hex, word, param, symbol, brace, plain] = match;
        if (brace === "{") {
            flush();
            stack.push(state);
            state = { ...state };
        } else if (brace === "}") {
            flush();
            state = stack.pop() || state;
            drop = 0;
        } else if (hex) {
            if (drop > 0) drop -= 1;
            else if (!state.skip) pending.push(parseInt(hex, 16));
        } else if (word) {
            if (RTF_SKIP.has(word)) state.skip = true;
            else if (word === "ansicpg") decoder = new TextDecoder(RTF_CODEPAGES[param] || "windows-1252");
            else if (word === "uc") state.uc = Number(param) || 0;
            else if (word === "u") {
                const code = Number(param);
                emit(String.fromCharCode(code < 0 ? code + 65536 : code));
                drop = state.uc;
            } else if (word === "par" || word === "line" || word === "row" || word === "sect") emit("\n");
            else if (word === "tab" || word === "cell") emit("\t");
        } else if (symbol) {
            if (symbol === "*") state.skip = true;
            else if ("\\{}".includes(symbol)) emit(symbol);
            else if (symbol === "~") emit(" ");
            else if (symbol === "\n" || symbol === "\r") emit("\n");
        } else if (plain) {
            let text = plain.replace(/[\r\n]/g, "");
            if (drop > 0) {
                const cut = Math.min(drop, text.length);
                text = text.slice(cut);
                drop -= cut;
            }
            if (text) emit(text);
        }
    }
    flush();
    return out;
}
