import type { CrewRoleId } from "./roles";

export type CrewTraceStep = {
    role: CrewRoleId;
    titleZh: string;
    ok: boolean;
    detail?: string;
    model?: string;
};

export type SubAgentStatus = "running" | "completed" | "failed";

export type SubAgentEvent = {
    type: "start" | "delta" | "end";
    runId: string;
    role: CrewRoleId;
    titleZh: string;
    model?: string;
    text?: string;
    error?: string;
};

export type SubAgentCard = {
    runId: string;
    role: CrewRoleId;
    titleZh: string;
    model?: string;
    status: SubAgentStatus;
    preview?: string;
    error?: string;
};

export function applySubAgentEvent(cards: SubAgentCard[], event: SubAgentEvent): SubAgentCard[] {
    const existing = cards.find((card) => card.runId === event.runId);
    if (event.type === "start") {
        const next: SubAgentCard = {
            runId: event.runId,
            role: event.role,
            titleZh: event.titleZh,
            model: event.model,
            status: "running",
        };
        if (!existing) return [...cards, next];
        return cards.map((card) => (card.runId === event.runId ? { ...card, ...next } : card));
    }
    if (!existing) {
        return [
            ...cards,
            {
                runId: event.runId,
                role: event.role,
                titleZh: event.titleZh,
                model: event.model,
                status: event.type === "end" ? (event.error ? "failed" : "completed") : "running",
                preview: event.text,
                error: event.error,
            },
        ];
    }
    return cards.map((card) => {
        if (card.runId !== event.runId) return card;
        if (event.type === "delta") {
            return { ...card, preview: event.text || card.preview, status: "running" };
        }
        return {
            ...card,
            status: event.error ? "failed" : "completed",
            preview: event.text || card.preview,
            error: event.error,
        };
    });
}
