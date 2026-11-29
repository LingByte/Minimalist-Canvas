import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { SITE_TOOL_NAMES } from "@canvas/lib/agent/agent-site-tools";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(rel: string) {
    return fs.readFileSync(path.join(root, rel), "utf8");
}

function mcpToolNames(source: string) {
    const block = source.match(/fn tool_list\(\)[\s\S]*?^\}$/m)?.[0] ?? "";
    return [...block.matchAll(/"name":\s*"([^"]+)"/g)].map((m) => m[1]);
}

describe("regression: MCP bridge", () => {
    it("registers MCP + media invoke handlers", () => {
        const lib = read("src-tauri/src/lib.rs");
        for (const cmd of [
            "mcp::mcp_endpoint",
            "mcp::mcp_tool_result",
            "mcp::mcp_registered",
            "mcp::register_codex_mcp",
            "mcp::open_codex_terminal",
            "media_api::media_api_endpoint",
            "media_api::media_api_result",
        ]) {
            expect(lib).toContain(cmd);
        }
    });

    it("keeps MCP tool catalog aligned with site tools + canvas ops", () => {
        const names = mcpToolNames(read("src-tauri/src/mcp.rs"));
        expect(names).toEqual(
            expect.arrayContaining([
                "canvas_get_state",
                "canvas_apply_ops",
                "canvas_undo_ops",
                ...SITE_TOOL_NAMES,
            ]),
        );
        for (const tool of SITE_TOOL_NAMES) {
            expect(names).toContain(tool);
        }
    });

    it("handles canvas ops in the bridge and mounts bridges in the layout", () => {
        const bridge = read("src/features/canvas/hooks/use-mcp-bridge.ts");
        expect(bridge).toContain('case "canvas_get_state"');
        expect(bridge).toContain('case "canvas_apply_ops"');
        expect(bridge).toContain('case "canvas_undo_ops"');
        expect(bridge).toContain("isSiteTool(name)");
        expect(bridge).toContain('listen<McpToolCallPayload>("mcp:tool-call"');

        const layout = read("src/features/canvas/layouts/user-layout.tsx");
        expect(layout).toContain("useMcpBridge()");
        expect(layout).toContain("useMediaApiBridge()");
    });

    it("documents intentional Codex MCP server id infinite-canvas", () => {
        const mcp = read("src-tauri/src/mcp.rs");
        expect(mcp).toContain('"infinite-canvas"');
        expect(mcp).toContain('mcp", "add", "infinite-canvas"');
    });
});
