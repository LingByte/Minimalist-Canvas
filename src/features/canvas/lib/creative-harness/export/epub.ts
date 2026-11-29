/**
 * EPUB package with dual EPUB3 nav + EPUB2 NCX for older Kindle / Send-to-Kindle.
 */
import { strToU8, zipSync } from "fflate";

export type EpubChapter = {
    id: string;
    title: string;
    bodyMarkdown: string;
};

function escapeXml(text: string): string {
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function markdownToXhtmlBody(md: string): string {
    const lines = md.replace(/\r\n/g, "\n").split("\n");
    const out: string[] = [];
    let para: string[] = [];
    const flush = () => {
        if (!para.length) return;
        out.push(`<p>${escapeXml(para.join(" ")).replace(/\s+/g, " ").trim()}</p>`);
        para = [];
    };
    for (const line of lines) {
        if (/^#\s+/.test(line)) {
            flush();
            out.push(`<h1>${escapeXml(line.replace(/^#\s+/, ""))}</h1>`);
        } else if (/^##\s+/.test(line)) {
            flush();
            out.push(`<h2>${escapeXml(line.replace(/^##\s+/, ""))}</h2>`);
        } else if (!line.trim()) {
            flush();
        } else {
            para.push(line.trim());
        }
    }
    flush();
    return out.join("\n");
}

function chapterXhtml(title: string, bodyMarkdown: string): string {
    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="zh" lang="zh">
<head>
  <meta charset="UTF-8"/>
  <title>${escapeXml(title)}</title>
  <link rel="stylesheet" type="text/css" href="../stylesheet.css"/>
</head>
<body>
${markdownToXhtmlBody(bodyMarkdown)}
</body>
</html>
`;
}

function buildNcx(title: string, chapters: EpubChapter[], bookId: string): string {
    const navPoints = chapters
        .map(
            (ch, i) => `    <navPoint id="navpoint-${i + 1}" playOrder="${i + 1}">
      <navLabel><text>${escapeXml(ch.title)}</text></navLabel>
      <content src="chapters/chap-${String(i + 1).padStart(3, "0")}.xhtml"/>
    </navPoint>`,
        )
        .join("\n");
    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE ncx PUBLIC "-//NISO//DTD ncx 2005-1//EN" "http://www.daisy.org/z3986/2005/ncx-2005-1.dtd">
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="urn:uuid:${bookId}"/>
    <meta name="dtb:depth" content="1"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle><text>${escapeXml(title)}</text></docTitle>
  <navMap>
${navPoints}
  </navMap>
</ncx>
`;
}

/** Returns EPUB bytes (application/epub+zip). */
export function buildEpubPackage(input: {
    title: string;
    author?: string;
    language?: string;
    chapters: EpubChapter[];
}): Uint8Array {
    const title = input.title || "Untitled";
    const author = input.author || "Minimalist Canvas";
    const language = input.language || "zh";
    const chapters = input.chapters.length
        ? input.chapters
        : [{ id: "c1", title: "正文", bodyMarkdown: "（空）" }];

    const stylesheet = `body{font-family:serif;line-height:1.6;margin:1em}
h1,h2{page-break-before:always}p{text-indent:2em;margin:0.4em 0}`;

    const manifestItems = chapters
        .map(
            (ch, i) =>
                `    <item id="chap${i + 1}" href="chapters/chap-${String(i + 1).padStart(3, "0")}.xhtml" media-type="application/xhtml+xml"/>`,
        )
        .join("\n");
    const spine = chapters.map((_, i) => `    <itemref idref="chap${i + 1}"/>`).join("\n");
    const navLis = chapters
        .map(
            (ch, i) =>
                `      <li><a href="chapters/chap-${String(i + 1).padStart(3, "0")}.xhtml">${escapeXml(ch.title)}</a></li>`,
        )
        .join("\n");

    // Shared uuid for OPF + NCX (Kindle / Send-to-Kindle expect matching ids).
    const bookId = cryptoRandomId();

    // EPUB 3 package + EPUB 2 NCX for older Kindle / Send-to-Kindle.
    const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" prefix="ibooks: http://vocabulary.itunes.apple.com/rdf/ibooks/vocabulary-extensions-1.0/">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:identifier id="book-id">urn:uuid:${bookId}</dc:identifier>
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:creator>${escapeXml(author)}</dc:creator>
    <dc:language>${escapeXml(language)}</dc:language>
    <meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d+Z$/, "Z")}</meta>
    <meta name="cover" content=""/>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="css" href="stylesheet.css" media-type="text/css"/>
${manifestItems}
  </manifest>
  <spine toc="ncx">
${spine}
  </spine>
</package>
`;

    const nav = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escapeXml(language)}" lang="${escapeXml(language)}">
<head><meta charset="UTF-8"/><title>目录</title></head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>目录</h1>
    <ol>
${navLis}
    </ol>
  </nav>
</body>
</html>
`;

    const container = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
`;

    const files: Parameters<typeof zipSync>[0] = {
        mimetype: [strToU8("application/epub+zip"), { level: 0 }],
        "META-INF/container.xml": strToU8(container),
        "OEBPS/content.opf": strToU8(opf),
        "OEBPS/nav.xhtml": strToU8(nav),
        "OEBPS/toc.ncx": strToU8(buildNcx(title, chapters, bookId)),
        "OEBPS/stylesheet.css": strToU8(stylesheet),
    };

    chapters.forEach((ch, i) => {
        const name = `OEBPS/chapters/chap-${String(i + 1).padStart(3, "0")}.xhtml`;
        files[name] = strToU8(chapterXhtml(ch.title, ch.bodyMarkdown));
    });

    return zipSync(files, { level: 6 });
}

function cryptoRandomId(): string {
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
    return `mc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
