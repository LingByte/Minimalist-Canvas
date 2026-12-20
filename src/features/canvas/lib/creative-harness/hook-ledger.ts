/** Structured hook ledger. Markdown table is the human projection; JSON is validated truth. */

export const HOOK_STATUSES = ["open", "progressing", "deferred", "resolved"] as const;
export type HookStatus = (typeof HOOK_STATUSES)[number];

export type HookRecord = {
    id: string;
    content: string;
    plantedAt: number;
    status: HookStatus;
    payoff?: string;
    lastAdvanced?: number;
};

export type HookOps = {
    mention?: string[];
    resolve?: string[];
    defer?: string[];
    add?: Array<{ id?: string; content: string; payoff?: string }>;
};

export type HookApplyResult = {
    hooks: HookRecord[];
    markdown: string;
    json: string;
    decisions: string[];
    /** Ops the settler asked for that were skipped (unknown id, duplicate id, empty content). */
    skipped: string[];
};

const STATUS_SET = new Set<string>(HOOK_STATUSES);

export function parseHooksMarkdown(md: string): HookRecord[] {
    const hooks: HookRecord[] = [];
    const seen = new Set<string>();
    for (const line of md.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("|")) continue;
        const parts = trimmed.split("|").slice(1, -1).map((c) => c.trim());
        if (parts.length < 3) continue;
        if (/^-{2,}$/.test(parts[0]) || /^id$/i.test(parts[0]) || parts[0] === "---") continue;
        const id = parts[0];
        if (!id || seen.has(id) || id === "内容") continue;
        seen.add(id);
        const plantedAt = Number(parts[2]) || 0;
        const status = normalizeStatus(parts[3]);
        hooks.push({
            id,
            content: parts[1] || id,
            plantedAt,
            status,
            payoff: parts[4] || undefined,
            lastAdvanced: Number(parts[5]) || undefined,
        });
    }
    return hooks;
}

export function renderHooksMarkdown(hooks: HookRecord[]): string {
    const rows = hooks.map(
        (h) =>
            `| ${h.id} | ${h.content} | ${h.plantedAt} | ${h.status} | ${h.payoff || ""} | ${h.lastAdvanced ?? ""} |`,
    );
    return [
        "# 伏笔池",
        "",
        "| id | 内容 | 埋设章 | 状态 | 回收预期 | 最近推进章 |",
        "| --- | --- | --- | --- | --- | --- |",
        ...rows,
        "",
    ].join("\n");
}

export function applyHookOps(
    existing: HookRecord[],
    ops: HookOps | undefined,
    chapter: number,
): HookApplyResult {
    const working = existing.map((h) => ({ ...h }));
    const byId = new Map(working.map((h) => [h.id, h]));
    const decisions: string[] = [];
    const skipped: string[] = [];

    // Adds settle first so a chapter that plants a hook and touches it in the same pass
    // validates against the post-add ledger instead of being rejected.
    for (const candidate of ops?.add || []) {
        const content = (candidate.content || "").trim();
        const id = (candidate.id || slugHookId(content, byId.size + 1)).trim();
        if (!content) {
            skipped.push(`add ${id}: new hook requires content`);
            continue;
        }
        if (byId.has(id)) {
            skipped.push(`add ${id}: duplicate id`);
            continue;
        }
        const created: HookRecord = {
            id,
            content,
            plantedAt: chapter,
            status: "open",
            payoff: candidate.payoff,
            lastAdvanced: chapter,
        };
        working.push(created);
        byId.set(id, created);
        decisions.push(`add ${id}`);
    }

    // Unknown ids are model hallucinations (e.g. "H001" against an empty pool). Skip and
    // record them rather than discarding a finished chapter; the harness surfaces them.
    const touch = (op: "mention" | "defer" | "resolve", ids: string[] | undefined, apply: (hook: HookRecord) => void) => {
        for (const id of unique(ids)) {
            const hook = byId.get(id);
            if (!hook) {
                skipped.push(`${op} ${id}: unknown id`);
                continue;
            }
            apply(hook);
            hook.lastAdvanced = chapter;
            decisions.push(`${op} ${id}`);
        }
    };
    touch("mention", ops?.mention, (hook) => {
        if (hook.status === "open") hook.status = "progressing";
    });
    touch("defer", ops?.defer, (hook) => {
        if (hook.status !== "resolved") hook.status = "deferred";
    });
    touch("resolve", ops?.resolve, (hook) => {
        hook.status = "resolved";
    });

    const invalid = working.find((h) => !STATUS_SET.has(h.status) || !h.id || h.plantedAt < 0);
    if (invalid) throw new Error(`invalid hook record: ${invalid.id}`);

    return {
        hooks: working,
        markdown: renderHooksMarkdown(working),
        json: JSON.stringify({ version: 1, hooks: working }, null, 2),
        decisions,
        skipped,
    };
}

export function validateHooksMarkdown(md: string): string[] {
    // parseHooksMarkdown silently dedups ids, maps unknown statuses to "open" and bad
    // plantedAt to 0, so the parsed records alone can never fail; inspect the raw rows too.
    const issues = inspectHooksMarkdownRows(md);
    const hooks = parseHooksMarkdown(md);
    const seen = new Set<string>();
    for (const hook of hooks) {
        if (seen.has(hook.id)) issues.push(`duplicate hook id: ${hook.id}`);
        seen.add(hook.id);
        if (!STATUS_SET.has(hook.status)) issues.push(`bad status on ${hook.id}: ${hook.status}`);
        if (!Number.isInteger(hook.plantedAt) || hook.plantedAt < 0) issues.push(`bad plantedAt on ${hook.id}`);
    }
    return issues;
}

const STATUS_ALIASES = new Set([
    ...HOOK_STATUSES,
    "未回收",
    "开放",
    "推进",
    "进行",
    "暂缓",
    "已回收",
    "关闭",
]);

/** Raw table checks for what the parser normalizes away. */
export function inspectHooksMarkdownRows(md: string): string[] {
    const issues: string[] = [];
    const seen = new Set<string>();
    for (const line of md.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("|")) continue;
        const parts = trimmed.split("|").slice(1, -1).map((c) => c.trim());
        if (parts.length < 3) continue;
        if (/^-{2,}$/.test(parts[0]) || /^id$/i.test(parts[0]) || parts[0] === "---") continue;
        const id = parts[0];
        if (!id || id === "内容") continue;
        if (seen.has(id)) issues.push(`duplicate hook id: ${id}`);
        seen.add(id);
        const status = parts[3] || "open";
        if (!STATUS_ALIASES.has(status.toLowerCase())) issues.push(`bad status on ${id}: ${status}`);
        const plantedRaw = parts[2];
        if (plantedRaw != null && plantedRaw !== "") {
            const planted = Number(plantedRaw);
            if (!Number.isInteger(planted) || planted < 0) issues.push(`bad plantedAt on ${id}: ${plantedRaw}`);
        }
    }
    return issues;
}

function normalizeStatus(raw?: string): HookStatus {
    const value = (raw || "open").toLowerCase();
    if (value === "open" || value === "未回收" || value === "开放") return "open";
    if (value === "progressing" || value === "推进" || value === "进行") return "progressing";
    if (value === "deferred" || value === "暂缓") return "deferred";
    if (value === "resolved" || value === "已回收" || value === "关闭") return "resolved";
    return "open";
}

function unique(ids?: string[]): string[] {
    return [...new Set((ids || []).map((id) => id.trim()).filter(Boolean))];
}

function slugHookId(content: string, n: number): string {
    const slug = content.replace(/[^\w\u4e00-\u9fff]+/g, "").slice(0, 8) || "hook";
    return `h${n}-${slug}`;
}
