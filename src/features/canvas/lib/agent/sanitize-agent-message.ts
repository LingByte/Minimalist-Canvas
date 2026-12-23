const NODE_ID =
    "(?:text|image|video|audio|config|script|director|group)-(?:[0-9]{10,}(?:-[A-Za-z0-9]+)?|[A-Za-z0-9_-]{16,})";

/** Drop inline path dumps like `已落盘：a, b, c` — chips below carry the same links. */
export function stripEmbeddedWorkspacePaths(text: string): string {
    return text
        .replace(/^(已落盘|Persisted)[：:]\s*(?:\.minimalist|chapters|works)\/[^\n]*/i, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

/** Hide canvas node ids in user-facing assistant replies. */
export function stripAssistantNodeIds(text: string): string {
    const parenthetical = new RegExp(`[（(]\\s*\`?${NODE_ID}\`?\\s*[）)]`, "g");
    const fenced = new RegExp(`\`${NODE_ID}\``, "g");
    const bare = new RegExp(`\\b${NODE_ID}\\b`, "g");
    return text
        .replace(parenthetical, "")
        .replace(fenced, "")
        .replace(bare, "")
        .replace(/[ \t]{2,}/g, " ")
        .replace(/ +\n/g, "\n")
        .replace(/\*\*([^*]+)\*\*\s*[:：]\s*/g, "**$1**：")
        .replace(/([^\s*])\s+[:：]\s*/g, "$1：")
        .replace(/[ \t]+([，。！？、,.!?])/g, "$1")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

export function sanitizeAssistantChatText(text: string): string {
    return stripAssistantNodeIds(stripEmbeddedWorkspacePaths(text));
}
