import { imageExtensions } from "@canvas/components/project/file-tree/file-tree-constants";

export type FilePreviewKind = "text" | "image" | "pdf" | "binary";

const PDF_EXTENSIONS = new Set(["pdf"]);

export function getFilePreviewKind(path: string | null | undefined): FilePreviewKind {
    if (!path) return "text";
    const ext = path.split(".").pop()?.toLowerCase() ?? "";
    if (imageExtensions.has(ext)) return "image";
    if (PDF_EXTENSIONS.has(ext)) return "pdf";
    return "text";
}

export function isMarkdownFile(filePath: string): boolean {
    const ext = filePath.split(".").pop()?.toLowerCase() ?? "";
    return ext === "md" || ext === "mdx" || ext === "markdown";
}

export function getLanguageFromPath(filePath: string): string {
    const ext = filePath.split(".").pop()?.toLowerCase() ?? "";
    const langMap: Record<string, string> = {
        ts: "typescript",
        tsx: "typescript",
        js: "javascript",
        jsx: "javascript",
        json: "json",
        html: "html",
        css: "css",
        scss: "scss",
        less: "less",
        md: "markdown",
        mdx: "markdown",
        markdown: "markdown",
        rs: "rust",
        py: "python",
        go: "go",
        java: "java",
        cpp: "cpp",
        c: "c",
        h: "c",
        hpp: "cpp",
        sh: "shell",
        bash: "shell",
        zsh: "shell",
        yml: "yaml",
        yaml: "yaml",
        toml: "toml",
        xml: "xml",
        sql: "sql",
        dockerfile: "dockerfile",
        lua: "lua",
        rb: "ruby",
        swift: "swift",
        kt: "kotlin",
        dart: "dart",
        svelte: "html",
        vue: "html",
    };
    return langMap[ext] || "plaintext";
}

export function isBinaryContentError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error ?? "");
    return /utf-?8|binary|decode|invalid/i.test(message);
}
