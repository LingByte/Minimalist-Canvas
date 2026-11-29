import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(rel: string) {
    return fs.readFileSync(path.join(root, rel), "utf8");
}

function commandFns(source: string) {
    return [...source.matchAll(/#\[tauri::command\][\s\S]*?pub (?:async )?fn (\w+)/g)].map((m) => m[1]);
}

describe("regression: Tauri command manifest", () => {
    it("registers every tomato / mcp / media_api command in generate_handler", () => {
        const lib = read("src-tauri/src/lib.rs");
        const modules = [
            ["tomato", "src-tauri/src/tomato.rs"],
            ["mcp", "src-tauri/src/mcp.rs"],
            ["media_api", "src-tauri/src/media_api.rs"],
        ] as const;

        for (const [mod, file] of modules) {
            for (const name of commandFns(read(file))) {
                expect(lib, `missing ${mod}::${name}`).toContain(`${mod}::${name}`);
            }
        }
    });

    it("keeps media bridge event names matched across Rust and TS", () => {
        expect(read("src-tauri/src/media_api.rs")).toContain('"media-api:request"');
        expect(read("src/features/canvas/hooks/use-media-api-bridge.ts")).toContain(
            'listen<MediaApiRequest>("media-api:request"',
        );
        expect(read("src-tauri/src/mcp.rs")).toContain('"mcp:tool-call"');
    });
});
