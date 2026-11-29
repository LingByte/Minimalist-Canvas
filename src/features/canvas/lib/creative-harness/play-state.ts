export type PlayWorldState = {
    version: 1;
    turn: number;
    location: string;
    time: string;
    flags: Record<string, boolean | number | string>;
    inventory: string[];
    relations: Record<string, number>;
    characters: Record<string, { status?: string; notes?: string }>;
    history: Array<{ turn: number; action: string; narration: string }>;
};

export type PlayStepResult = {
    worldState: PlayWorldState;
    narration: string;
    options: string[];
};

export function emptyPlayWorld(location = "起点"): PlayWorldState {
    return {
        version: 1,
        turn: 0,
        location,
        time: "day-0",
        flags: {},
        inventory: [],
        relations: {},
        characters: {},
        history: [],
    };
}

export function normalizePlayWorld(raw: unknown): PlayWorldState {
    const input = (raw && typeof raw === "object" ? raw : {}) as Partial<PlayWorldState>;
    const base = emptyPlayWorld(String(input.location || "起点"));
    return {
        version: 1,
        turn: Number.isFinite(input.turn) ? Number(input.turn) : 0,
        location: String(input.location || base.location),
        time: String(input.time || base.time),
        flags: input.flags && typeof input.flags === "object" ? { ...input.flags } : {},
        inventory: Array.isArray(input.inventory) ? input.inventory.map(String) : [],
        relations: input.relations && typeof input.relations === "object" ? { ...input.relations } : {},
        characters: input.characters && typeof input.characters === "object" ? { ...input.characters } : {},
        history: Array.isArray(input.history)
            ? input.history.map((h) => ({
                  turn: Number((h as { turn?: number }).turn) || 0,
                  action: String((h as { action?: string }).action || ""),
                  narration: String((h as { narration?: string }).narration || ""),
              }))
            : [],
    };
}

/** Deterministic merge of model delta onto previous world state. */
export function reducePlayStep(
    prev: PlayWorldState,
    action: string,
    delta: {
        worldState?: unknown;
        narration?: string;
        options?: string[];
        flagOps?: Record<string, boolean | number | string>;
        inventoryAdd?: string[];
        inventoryRemove?: string[];
        location?: string;
        time?: string;
    },
): PlayStepResult {
    const next = normalizePlayWorld(delta.worldState ?? prev);
    next.turn = prev.turn + 1;
    if (delta.location) next.location = delta.location;
    if (delta.time) next.time = delta.time;
    if (delta.flagOps) next.flags = { ...next.flags, ...delta.flagOps };
    if (delta.inventoryAdd?.length) {
        next.inventory = [...new Set([...next.inventory, ...delta.inventoryAdd.map(String)])];
    }
    if (delta.inventoryRemove?.length) {
        const drop = new Set(delta.inventoryRemove.map(String));
        next.inventory = next.inventory.filter((item) => !drop.has(item));
    }
    const narration = String(delta.narration || "").trim() || "（无旁白）";
    next.history = [...prev.history, { turn: next.turn, action, narration }].slice(-40);
    return {
        worldState: next,
        narration,
        options: (delta.options || []).map(String).filter(Boolean),
    };
}

export function renderHud(state: PlayWorldState, narration: string, options: string[]): string {
    return [
        "# HUD",
        "",
        `- 回合：${state.turn}`,
        `- 地点：${state.location}`,
        `- 时间：${state.time}`,
        `- 物品：${state.inventory.join("、") || "无"}`,
        "",
        "## 旁白",
        "",
        narration,
        "",
        "## 选项",
        "",
        ...(options.length ? options.map((o) => `- ${o}`) : ["- （自由行动）"]),
        "",
        "## 标记",
        "",
        "```json",
        JSON.stringify(state.flags, null, 2),
        "```",
        "",
    ].join("\n");
}

export function playSnapshotPath(root: string, turn: number): string {
    return `${root}/source/snapshots/turn-${String(turn).padStart(4, "0")}.json`;
}
