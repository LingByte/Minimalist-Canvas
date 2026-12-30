/** Side-channel progress of a streaming model turn, for display only. */
export type AgentStreamObserver = {
    /** Full reasoning text so far. */
    onReasoning?: (text: string) => void;
    /** Tool call currently being generated; `args` is partial JSON. */
    onToolProgress?: (name: string, args: string) => void;
};

export function reasoningPiece(source: Record<string, unknown> | undefined): string {
    if (!source) return "";
    for (const key of ["reasoning_content", "reasoning", "thinking", "thinking_content", "reasoning_text", "reasoning_summary", "thought", "thoughts"]) {
        const value = source[key];
        if (typeof value === "string" && value) return value;
        if (value && typeof value === "object" && !Array.isArray(value)) {
            const nested = (value as { content?: unknown; text?: unknown }).content ?? (value as { text?: unknown }).text;
            if (typeof nested === "string" && nested) return nested;
        }
    }
    if (Array.isArray(source.reasoning_details)) {
        return source.reasoning_details
            .map((item) => (item && typeof item === "object" ? (item as { text?: unknown; summary?: unknown }) : {}))
            .map((item) => (typeof item.text === "string" ? item.text : typeof item.summary === "string" ? item.summary : ""))
            .join("");
    }
    return "";
}

/** Some models inline their reasoning in a leading <think> block. */
export function splitInlineThinking(text: string, streaming = false): { reasoning: string; content: string } {
    const trimmed = text.trimStart();
    const open = /^<(think|thinking|thought)>/.exec(trimmed);
    if (!open) {
        if (streaming && trimmed && ("<thinking>".startsWith(trimmed) || "<thought>".startsWith(trimmed))) return { reasoning: "", content: "" };
        return { reasoning: "", content: text };
    }
    const body = trimmed.slice(open[0].length);
    const close = `</${open[1]}>`;
    const end = body.indexOf(close);
    if (end < 0) return { reasoning: body.trim(), content: "" };
    return { reasoning: body.slice(0, end).trim(), content: body.slice(end + close.length).trimStart() };
}
