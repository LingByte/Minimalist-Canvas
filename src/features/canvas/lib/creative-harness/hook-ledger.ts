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

    for (const id of unique(ops?.mention)) {
        const hook = byId.get(id);
        if (!hook) throw new Error(`hook mention unknown id: ${id}`);
        if (hook.status === "open") hook.status = "progressing";
        hook.lastAdvanced = chapter;
        decisions.push(`mention ${id}`);
    }
    for (const id of unique(ops?.defer)) {
        const hook = byId.get(id);
        if (!hook) throw new Error(`hook defer unknown id: ${id}`);
        if (hook.status !== "resolved") hook.status = "deferred";
        hook.lastAdvanced = chapter;
        decisions.push(`defer ${id}`);
    }
    for (const id of unique(ops?.resolve)) {
        const hook = byId.get(id);
        if (!hook) throw new Error(`hook resolve unknown id: ${id}`);
        hook.status = "resolved";
        hook.lastAdvanced = chapter;
        decisions.push(`resolve ${id}`);
    }
    for (const candidate of ops?.add || []) {
        const content = (candidate.content || "").trim();
        if (!content) throw new Error("new hook requires content");
        const id = (candidate.id || slugHookId(content, byId.size + 1)).trim();
        if (byId.has(id)) throw new Error(`duplicate hook id: ${id}`);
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

    const invalid = working.find((h) => !STATUS_SET.has(h.status) || !h.id || h.plantedAt < 0);
    if (invalid) throw new Error(`invalid hook record: ${invalid.id}`);

    return {
        hooks: working,
        markdown: renderHooksMarkdown(working),
        json: JSON.stringify({ version: 1, hooks: working }, null, 2),
        decisions,
    };
}

export function validateHooksMarkdown(md: string): string[] {
    const issues: string[] = [];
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

