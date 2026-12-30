import { useEffect, useMemo, useState } from "react";
import { Copy } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useCopyText } from "@canvas/hooks/use-copy-text";
import { formatToolIo, loadAgentToolIo, type AgentToolIo } from "@canvas/lib/agent/agent-run-progress";
import type { canvasThemes } from "@canvas/lib/canvas-theme";

type Theme = (typeof canvasThemes)[keyof typeof canvasThemes];
const PREVIEW_CHARS = 20_000;

export function AgentToolIoBlock({ id, detail, theme }: { id?: string; detail: Record<string, unknown>; theme: Theme }) {
    const { t } = useTranslation();
    const live = detail.arguments !== undefined || detail.result !== undefined;
    const liveIo = useMemo(() => (live ? { input: formatToolIo(detail.arguments), output: formatToolIo(detail.result) } : null), [live, detail.arguments, detail.result]);
    const [stored, setStored] = useState<AgentToolIo | null | undefined>(undefined);

    useEffect(() => {
        if (live || !id) return;
        let active = true;
        void loadAgentToolIo(id).then((io) => active && setStored(io));
        return () => {
            active = false;
        };
    }, [id, live]);

    const io = liveIo || stored;
    const running = detail.status === "running";
    return (
        <div className="mt-1.5 space-y-1.5 text-[11px] leading-4" style={{ color: theme.node.muted }}>
            {io ? (
                <>
                    {io.input ? <IoSection label={t("agent.message.toolInput")} text={io.input} theme={theme} /> : null}
                    {io.output ? (
                        <IoSection label={t("agent.message.toolOutput")} text={io.output} theme={theme} />
                    ) : running ? (
                        <div className="opacity-60">{t("agent.message.toolOutputPending")}</div>
                    ) : null}
                </>
            ) : (
                <div className="opacity-60">{t(stored === undefined && id ? "agent.message.toolIoLoading" : "agent.message.toolIoMissing")}</div>
            )}
        </div>
    );
}

function IoSection({ label, text, theme }: { label: string; text: string; theme: Theme }) {
    const { t } = useTranslation();
    const copyText = useCopyText();
    const [full, setFull] = useState(false);
    const clipped = !full && text.length > PREVIEW_CHARS;
    return (
        <div className="overflow-hidden rounded-md border" style={{ borderColor: theme.node.stroke, background: theme.toolbar.panel }}>
            <div className="flex items-center justify-between border-b py-0.5 pl-2 pr-1" style={{ borderColor: `${theme.node.stroke}80` }}>
                <span>{label}</span>
                <button type="button" className="grid size-5 place-items-center rounded opacity-60 hover:opacity-100" aria-label={`${t("common.copy")} ${label}`} title={t("common.copy")} onClick={() => copyText(text)}>
                    <Copy className="size-3" />
                </button>
            </div>
            <pre className="thin-scrollbar m-0 max-h-56 select-text overflow-auto whitespace-pre-wrap break-words px-2 py-1 font-mono text-[11px] leading-[15px]" style={{ color: theme.node.text }}>
                {clipped ? `${text.slice(0, PREVIEW_CHARS)}…` : text}
            </pre>
            {clipped ? (
                <button type="button" className="px-2 pb-1 underline opacity-70 hover:opacity-100" onClick={() => setFull(true)}>
                    {t("agent.message.toolIoShowAll", { count: text.length })}
                </button>
            ) : null}
        </div>
    );
}
