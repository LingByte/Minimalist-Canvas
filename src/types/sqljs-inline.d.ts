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
type InitSqlJs = (config?: { locateFile?: (file: string) => string }) => Promise<SqlJsStatic>;

declare module "sql.js" {
    const initSqlJs: InitSqlJs;
    export default initSqlJs;
}

declare module "sql.js/dist/sql-wasm.js" {
    const initSqlJs: InitSqlJs;
    export default initSqlJs;
}

declare module "sql.js/dist/sql-wasm-browser.js" {
    const initSqlJs: InitSqlJs;
    export default initSqlJs;
}
