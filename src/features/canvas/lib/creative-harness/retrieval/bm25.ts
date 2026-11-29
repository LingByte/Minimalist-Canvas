/** Lightweight BM25 over workspace materials (no SQLite dependency). */

export type Bm25Document = {
    id: string;
    path: string;
    text: string;
    purpose?: string;
};

export type Bm25Hit = {
    path: string;
    score: number;
    excerpt: string;
    purpose?: string;
};

const TOKEN_RE = /[\u4e00-\u9fff]|[a-z0-9_]{2,}/gi;

export function tokenize(text: string): string[] {
    const out: string[] = [];
    const lower = text.toLowerCase();
    let match: RegExpExecArray | null;
    const re = new RegExp(TOKEN_RE);
    while ((match = re.exec(lower))) {
        out.push(match[0]);
    }
    return out;
}

/**
 * Build a safe FTS5 MATCH query for CJK + Latin.
 * Strips FTS operators and joins tokens so Chinese queries don't need spaces.
 */
export function buildFtsMatchQuery(raw: string): string {
    const cleaned = raw
        .replace(/["'^~*:(){}[\]]/g, " ")
        .replace(/\b(AND|OR|NOT|NEAR)\b/gi, " ")
        .trim();
    if (!cleaned) return "";
    const tokens = tokenize(cleaned);
    if (!tokens.length) {
        // Fallback: quote the whole cleaned string.
        return `"${cleaned.replace(/"/g, "")}"`;
    }
    // Deduplicate while preserving order; OR across tokens is friendlier for CJK chars.
    const unique: string[] = [];
    for (const t of tokens) {
        if (!unique.includes(t)) unique.push(t);
    }
    return unique
        .slice(0, 24)
        .map((t) => `"${t.replace(/"/g, "")}"`)
        .join(" OR ");
}

function termFreqs(tokens: string[]): Map<string, number> {
    const map = new Map<string, number>();
    for (const t of tokens) map.set(t, (map.get(t) || 0) + 1);
    return map;
}

/** Rank documents with classic BM25 (k1=1.2, b=0.75). */
export function bm25Rank(query: string, docs: Bm25Document[], limit = 8): Bm25Hit[] {
    const qTokens = tokenize(query);
    if (!qTokens.length || !docs.length) return [];

    const docTokens = docs.map((d) => tokenize(d.text));
    const dfs = new Map<string, number>();
    const tfs = docTokens.map((tokens) => {
        const tf = termFreqs(tokens);
        for (const term of tf.keys()) dfs.set(term, (dfs.get(term) || 0) + 1);
        return tf;
    });
    const N = docs.length;
    const avgdl = docTokens.reduce((s, t) => s + t.length, 0) / Math.max(1, N);
    const k1 = 1.2;
    const b = 0.75;

    const scored = docs.map((doc, i) => {
        const tf = tfs[i];
        const dl = docTokens[i].length || 1;
        let score = 0;
        for (const term of qTokens) {
            const f = tf.get(term) || 0;
            if (!f) continue;
            const df = dfs.get(term) || 0;
            const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
            score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * dl) / avgdl)));
        }
        return {
            path: doc.path,
            score,
            excerpt: doc.text.replace(/^---[\s\S]*?---\s*/, "").trim().slice(0, 480),
            purpose: doc.purpose,
        };
    });

    return scored.filter((h) => h.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
}

export function parseMaterialFrontmatter(raw: string): { purpose?: string; body: string } {
    const m = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
    if (!m) return { body: raw };
    const purpose = m[1].match(/purpose:\s*(.+)/)?.[1]?.trim();
    return { purpose, body: m[2] };
}

export type MaterialIndexEntry = {
    path: string;
    purpose?: string;
    tokens: number;
    updatedAt: string;
};

export function buildMaterialIndexMeta(docs: Bm25Document[]): MaterialIndexEntry[] {
    return docs.map((d) => ({
        path: d.path,
        purpose: d.purpose,
        tokens: tokenize(d.text).length,
        updatedAt: new Date().toISOString(),
    }));
}
