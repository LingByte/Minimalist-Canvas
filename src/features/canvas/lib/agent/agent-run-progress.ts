import { kvStore } from "@canvas/services/fs-store";

export type AgentRunProgress = {
    phase: "waiting" | "reasoning" | "writing" | "preparing";
    startedAt: number;
    tool?: string;
    chars?: number;
    items?: number;
    /** Readable tail of the tool arguments generated so far. */
    preview?: string;
};

const ITEM_KEYS: Record<string, RegExp> = {
    canvas_update_node_prompts: /"nodeId"\s*:/g,
    canvas_apply_ops: /"type"\s*:\s*"(?:add_node|update_node|delete_node|connect_nodes|delete_connections|set_viewport|select_nodes|run_generation)"/g,
};

/** Count batch entries in partially streamed tool arguments. */
export function countToolItems(tool: string, args: string) {
    const pattern = ITEM_KEYS[tool];
    return pattern ? args.match(pattern)?.length || 0 : 0;
}

const PREVIEW_KEYS = new Set(["title", "name", "step", "prompt", "content", "text", "plotDescription", "query", "explanation", "instruction", "instructions", "description", "summary"]);
const PREVIEW_CHARS = 1500;

function unescapeJson(value: string) {
    return value.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_, code: string) => (code.length === 5 ? String.fromCharCode(parseInt(code.slice(1), 16)) : ({ n: "\n", t: " ", r: "" } as Record<string, string>)[code] ?? code));
}

/** Pull human-readable fields out of partially streamed tool arguments. */
export function previewToolArgs(args: string) {
    const lines: string[] = [];
    const seen = new Set<string>();
    for (const match of args.matchAll(/"(\w+)"\s*:\s*"((?:[^"\\]|\\.)*)/g)) {
        if (!PREVIEW_KEYS.has(match[1])) continue;
        const value = unescapeJson(match[2]).trim();
        if (!value || seen.has(value)) continue;
        seen.add(value);
        lines.push(match[1] === "title" ? `【${value}】` : value);
    }
    const text = lines.length ? lines.join("\n") : args;
    return text.length > PREVIEW_CHARS ? `…${text.slice(-PREVIEW_CHARS)}` : text;
}

export type AgentToolIo = { input: string; output: string };

const STORE = "agent_tool_io";
const MAX_STORED_CHARS = 200_000;

export function formatToolIo(value: unknown): string {
    if (value === undefined) return "";
    if (typeof value === "string") return value;
    try {
        return JSON.stringify(value, null, 2) ?? "";
    } catch {
        return String(value);
    }
}

function clip(text: string) {
    return text.length > MAX_STORED_CHARS ? `${text.slice(0, MAX_STORED_CHARS)}\n…` : text;
}

/** Chat threads sit in localStorage; tool payloads go to the larger store and load on demand. */
export function saveAgentToolIo(id: string, input: unknown, output: unknown) {
    const io: AgentToolIo = { input: clip(formatToolIo(input)), output: clip(formatToolIo(output)) };
    const write = () => Promise.resolve().then(() => kvStore(STORE).setItem(id, io));
    // Retry once in case storage was briefly unavailable.
    void write()
        .catch(() => new Promise((resolve) => setTimeout(resolve, 300)).then(write))
        .catch(() => undefined);
}

export async function loadAgentToolIo(id: string): Promise<AgentToolIo | null> {
    try {
        return (await kvStore(STORE).getItem<AgentToolIo>(id)) || null;
    } catch {
        return null;
    }
}

export function deleteAgentToolIo(ids: string[]) {
    for (const id of ids) {
        void Promise.resolve()
            .then(() => kvStore(STORE).removeItem(id))
            .catch(() => undefined);
    }
}
