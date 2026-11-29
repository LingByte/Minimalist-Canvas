export type StoryNode = {
    id: string;
    title: string;
    body: string;
    flags?: Record<string, unknown>;
};

export type StoryEdge = {
    from: string;
    to: string;
    label: string;
    condition?: string;
};

export type StoryGraph = {
    version: 1;
    startId: string;
    nodes: StoryNode[];
    edges: StoryEdge[];
};

export type GraphValidation = {
    ok: boolean;
    issues: string[];
};

export function emptyStoryGraph(title = "start"): StoryGraph {
    const id = "n1";
    return {
        version: 1,
        startId: id,
        nodes: [{ id, title, body: "" }],
        edges: [],
    };
}

export function normalizeStoryGraph(raw: unknown): StoryGraph {
    const input = (raw && typeof raw === "object" ? raw : {}) as Partial<StoryGraph> & {
        nodes?: Array<Partial<StoryNode>>;
        edges?: Array<Partial<StoryEdge>>;
    };
    const nodes: StoryNode[] = (input.nodes || []).map((n, i) => ({
        id: String(n.id || `n${i + 1}`),
        title: String(n.title || `节点${i + 1}`),
        body: String(n.body || ""),
        flags: n.flags && typeof n.flags === "object" ? (n.flags as Record<string, unknown>) : undefined,
    }));
    const edges: StoryEdge[] = (input.edges || []).map((e) => ({
        from: String(e.from || ""),
        to: String(e.to || ""),
        label: String(e.label || "选择"),
        condition: e.condition ? String(e.condition) : undefined,
    })).filter((e) => e.from && e.to);
    const startId = String(input.startId || nodes[0]?.id || "n1");
    if (!nodes.length) return emptyStoryGraph();
    if (!nodes.some((n) => n.id === startId)) {
        return { version: 1, startId: nodes[0].id, nodes, edges };
    }
    return { version: 1, startId, nodes, edges };
}

export function validateStoryGraph(graph: StoryGraph): GraphValidation {
    const issues: string[] = [];
    const ids = new Set(graph.nodes.map((n) => n.id));
    if (!ids.has(graph.startId)) issues.push(`startId ${graph.startId} missing`);
    if (new Set(graph.nodes.map((n) => n.id)).size !== graph.nodes.length) issues.push("duplicate node ids");
    for (const e of graph.edges) {
        if (!ids.has(e.from)) issues.push(`edge from missing: ${e.from}`);
        if (!ids.has(e.to)) issues.push(`edge to missing: ${e.to}`);
    }
    const reachable = new Set<string>();
    const queue = [graph.startId];
    while (queue.length) {
        const id = queue.shift()!;
        if (reachable.has(id)) continue;
        reachable.add(id);
        for (const e of graph.edges) {
            if (e.from === id && !reachable.has(e.to)) queue.push(e.to);
        }
    }
    for (const n of graph.nodes) {
        if (!reachable.has(n.id)) issues.push(`unreachable node: ${n.id}`);
    }
    return { ok: issues.length === 0, issues };
}

export function connectStoryChoice(graph: StoryGraph, from: string, to: string, label: string): StoryGraph {
    const next = normalizeStoryGraph(graph);
    next.edges.push({ from, to, label: label || "选择" });
    return next;
}

export function removeStoryNode(graph: StoryGraph, nodeId: string): StoryGraph {
    const next = normalizeStoryGraph(graph);
    next.nodes = next.nodes.filter((n) => n.id !== nodeId);
    next.edges = next.edges.filter((e) => e.from !== nodeId && e.to !== nodeId);
    if (next.startId === nodeId) next.startId = next.nodes[0]?.id || "n1";
    if (!next.nodes.length) return emptyStoryGraph();
    return next;
}

export function snapshotGraphName(root: string, tag = "auto"): string {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    return `${root}/source/snapshots/graph-${tag}-${stamp}.json`;
}
