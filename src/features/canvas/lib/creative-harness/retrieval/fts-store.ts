/**
 * Persistent SQLite FTS5 retrieval index for materials / memory projections.
 * DB path: `.minimalist/retrieval.db` (binary via HarnessFileStore.writeBytes).
 *
 * Browser/Tauri: sql.js wasm from /public/sql-wasm.wasm (no node:fs).
 * Vitest/Node: same wasm file resolved via process.cwd() (no createRequire).
 */
import type { HarnessFileStore } from "../contracts";
import { LONGFORM } from "../paths";
import { bm25Rank, buildFtsMatchQuery, parseMaterialFrontmatter, type Bm25Document, type Bm25Hit } from "./bm25";

export const RETRIEVAL_DB_PATH = ".minimalist/retrieval.db";

type SqlJsStatement = {
    bind: (params: unknown[]) => boolean;
    step: () => boolean;
    getAsObject: () => Record<string, unknown>;
    free: () => void;
};

type SqlJsDatabase = {
    run: (sql: string, params?: unknown[]) => void;
    exec: (sql: string) => Array<{ columns: string[]; values: unknown[][] }>;
    prepare: (sql: string) => SqlJsStatement;
    export: () => Uint8Array;
    close: () => void;
};

type SqlJsStatic = {
    Database: new (data?: ArrayLike<number> | null) => SqlJsDatabase;
};

let sqlPromise: Promise<SqlJsStatic> | null = null;

/** Vitest runs under jsdom (has `window`) but still has Node `process.versions.node`. */
function canResolveNodeWasm(): boolean {
    return typeof process !== "undefined" && Boolean(process.versions?.node);
}

async function loadSql(): Promise<SqlJsStatic> {
    if (!sqlPromise) {
        sqlPromise = (async () => {
            // Node/Vitest: classic sql-wasm.js (sync file locate works).
            // Browser/Tauri: sql-wasm-browser.js (no __filename/__dirname parse warnings).
            const mod = canResolveNodeWasm()
                ? await import("sql.js/dist/sql-wasm.js")
                : await import("sql.js/dist/sql-wasm-browser.js");
            const initSqlJs =
                (mod as { default?: (cfg?: unknown) => Promise<SqlJsStatic> }).default ||
                (mod as unknown as (cfg?: unknown) => Promise<SqlJsStatic>);
            return initSqlJs({
                locateFile: (file: string) => {
                    if (canResolveNodeWasm()) {
                        return `${process.cwd()}/node_modules/sql.js/dist/${file}`;
                    }
                    return `/${file}`;
                },
            });
        })();
    }
    return sqlPromise;
}

function ensureSchema(db: SqlJsDatabase) {
    db.run(`
      CREATE VIRTUAL TABLE IF NOT EXISTS materials_fts USING fts5(
        path UNINDEXED,
        purpose UNINDEXED,
        body,
        tokenize = 'unicode61'
      );
    `);
    db.run(`
      CREATE TABLE IF NOT EXISTS materials_meta (
        path TEXT PRIMARY KEY,
        purpose TEXT,
        updated_at TEXT
      );
    `);
}

async function readDbBytes(files: HarnessFileStore): Promise<Uint8Array | null> {
    if (files.readBytes && (await files.exists(RETRIEVAL_DB_PATH))) {
        try {
            return await files.readBytes(RETRIEVAL_DB_PATH);
        } catch {
            return null;
        }
    }
    return null;
}

async function openDb(files: HarnessFileStore): Promise<SqlJsDatabase> {
    const SQL = await loadSql();
    const bytes = await readDbBytes(files);
    const db = bytes?.byteLength ? new SQL.Database(bytes) : new SQL.Database();
    ensureSchema(db);
    return db;
}

async function persistDb(files: HarnessFileStore, db: SqlJsDatabase): Promise<string[]> {
    const bytes = db.export();
    const metaPath = `${RETRIEVAL_DB_PATH}.meta.json`;
    await files.writeText(
        metaPath,
        JSON.stringify({ bytes: bytes.byteLength, engine: "fts5", updatedAt: new Date().toISOString() }, null, 2),
    );
    if (files.writeBytes) {
        await files.writeBytes(RETRIEVAL_DB_PATH, bytes);
        return [RETRIEVAL_DB_PATH, metaPath];
    }
    return [metaPath];
}

export async function listMaterialDocuments(files: HarnessFileStore): Promise<Bm25Document[]> {
    const listing = await files.list(LONGFORM.materialsDir).catch(() => ({ files: [] as string[] }));
    const docs: Bm25Document[] = [];
    for (const file of listing.files) {
        const path = file.includes(LONGFORM.materialsDir) ? file : `${LONGFORM.materialsDir}/${file.split("/").pop()}`;
        if (path.endsWith("_index.json") || path.endsWith("_last-retrieval.md") || path.includes("retrieval.db")) continue;
        if (!(await files.exists(path))) continue;
        const raw = await files.readText(path);
        const { purpose, body } = parseMaterialFrontmatter(raw);
        docs.push({ id: path, path, text: body || raw, purpose });
    }
    return docs;
}

/** Full rebuild of FTS5 materials index from workspace files. */
export async function rebuildMaterialsFts(files: HarnessFileStore): Promise<{ paths: string[]; count: number }> {
    const docs = await listMaterialDocuments(files);
    try {
        const db = await openDb(files);
        db.run("DELETE FROM materials_fts");
        db.run("DELETE FROM materials_meta");
        for (const doc of docs) {
            db.run("INSERT INTO materials_fts(path, purpose, body) VALUES (?, ?, ?)", [
                doc.path,
                doc.purpose || "",
                doc.text,
            ]);
            db.run("INSERT OR REPLACE INTO materials_meta(path, purpose, updated_at) VALUES (?, ?, ?)", [
                doc.path,
                doc.purpose || "",
                new Date().toISOString(),
            ]);
        }
        const written = await persistDb(files, db);
        db.close();
        return { paths: written, count: docs.length };
    } catch (error) {
        console.warn("[retrieval] FTS5 rebuild failed, BM25-only this session", error);
        return { paths: [], count: docs.length };
    }
}

export async function searchMaterialsFts(
    files: HarnessFileStore,
    query: string,
    limit = 8,
    depth = 0,
): Promise<{ hits: Bm25Hit[]; engine: "fts5" | "bm25" }> {
    const docs = await listMaterialDocuments(files);
    if (!query.trim() || !docs.length) return { hits: [], engine: "bm25" };

    try {
        const db = await openDb(files);
        const countRows = db.exec("SELECT count(*) AS c FROM materials_fts");
        const count = Number(countRows[0]?.values?.[0]?.[0] || 0);
        if (count === 0 && docs.length) {
            db.close();
            // Rebuild at most once — empty index after rebuild falls back to BM25.
            if (depth >= 1) {
                return { hits: bm25Rank(query, docs, limit), engine: "bm25" };
            }
            await rebuildMaterialsFts(files);
            return searchMaterialsFts(files, query, limit, depth + 1);
        }

        const matchQuery = buildFtsMatchQuery(query);
        if (!matchQuery) {
            db.close();
            return { hits: bm25Rank(query, docs, limit), engine: "bm25" };
        }
        const stmt = db.prepare(
            `SELECT path, purpose, snippet(materials_fts, 2, '', '', '…', 48) AS excerpt, bm25(materials_fts) AS score
             FROM materials_fts
             WHERE materials_fts MATCH ?
             ORDER BY bm25(materials_fts)
             LIMIT ?`,
        );
        stmt.bind([matchQuery, limit]);
        const hits: Bm25Hit[] = [];
        while (stmt.step()) {
            const row = stmt.getAsObject();
            hits.push({
                path: String(row.path || ""),
                purpose: String(row.purpose || "") || undefined,
                excerpt: String(row.excerpt || ""),
                score: -Number(row.score || 0),
            });
        }
        stmt.free();
        db.close();
        if (hits.length) return { hits, engine: "fts5" };
    } catch (error) {
        console.warn("[retrieval] FTS5 search failed, falling back to BM25", error);
    }

    return { hits: bm25Rank(query, docs, limit), engine: "bm25" };
}
