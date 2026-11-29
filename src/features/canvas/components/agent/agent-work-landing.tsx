import { Settings2 } from "lucide-react";
import { Button } from "antd";
import { useTranslation } from "react-i18next";

import { SmartImage } from "@/components/smart-image";
import type { CanvasTheme } from "@canvas/lib/canvas-theme";

const CANVAS_SUGGESTIONS = [
    "agent.chat.suggestions.storyboard",
    "agent.chat.suggestions.memeStoryboard",
    "agent.chat.suggestions.shotList",
] as const;

/**
 * Empty chat landing. Work mode is a quiet prompt (no suggestion chips);
 * canvas mode keeps short starter prompts.
 */
export function AgentWorkLanding({
    variant,
    ready,
    logo,
    theme,
    onPickSuggestion,
    onOpenConfig,
}: {
    variant: "canvas" | "work";
    ready: boolean;
    logo?: string;
    theme: CanvasTheme;
    onPickSuggestion: (text: string) => void;
    onOpenConfig: () => void;
}) {
    const { t } = useTranslation();
    const isWork = variant === "work";

    return (
        <div className="flex h-full min-h-[280px] flex-col items-center justify-center px-6 py-8 text-center">
            {!isWork ? (
                <div
                    className="mb-4 grid size-12 place-items-center overflow-hidden rounded-2xl ring-1 ring-black/5 dark:ring-white/10"
                    style={{ background: theme.toolbar.activeBg, color: theme.node.text }}
                >
                    <SmartImage src={logo} alt="" className="size-7 object-contain" fallbackIconClassName="size-5" />
                </div>
            ) : null}

            <div
                className={`font-semibold tracking-tight ${
                    isWork ? "max-w-[280px] text-[1.35rem] leading-snug" : "text-base leading-6"
                }`}
            >
                {t(isWork ? "agent.chat.workEmptyTitle" : "agent.chat.emptyTitle")}
            </div>

            {ready ? (
                isWork ? (
                    <p className="mt-2 max-w-[260px] text-[13px] leading-5" style={{ color: theme.node.muted }}>
                        {t("agent.chat.workEmptyHint")}
                    </p>
                ) : (
                    <>
                        <p className="mt-1.5 max-w-[320px] text-sm leading-5" style={{ color: theme.node.muted }}>
                            {t("agent.chat.emptyHint")}
                        </p>
                        <div className="mt-5 flex max-w-[360px] flex-wrap justify-center gap-2">
                            {CANVAS_SUGGESTIONS.map((key) => (
                                <button
                                    key={key}
                                    type="button"
                                    className="rounded-full border px-3 py-1.5 text-left text-xs leading-4 transition hover:bg-black/5 dark:hover:bg-white/10"
                                    style={{ borderColor: theme.node.stroke, color: theme.node.text }}
                                    onClick={() => onPickSuggestion(t(key))}
                                >
                                    {t(key)}
                                </button>
                            ))}
                        </div>
                    </>
                )
            ) : (
                <>
                    <p className="mt-1.5 max-w-[260px] text-sm leading-5" style={{ color: theme.node.muted }}>
                        {t("agent.connect.configureAiFirst")}
                    </p>
                    <div
                        className="mt-4 w-full max-w-[280px] rounded-2xl border px-4 py-3 text-left"
                        style={{ borderColor: `${theme.node.stroke}88`, background: theme.toolbar.activeBg }}
                    >
                        <div
                            className="mb-2 text-[11px] font-medium uppercase tracking-[0.04em]"
                            style={{ color: theme.node.muted }}
                        >
                            {t("agent.connect.configureAiFirstHint")}
                        </div>
                        <ol className="space-y-2 text-sm leading-5" style={{ color: theme.node.text }}>
                            {[
                                "agent.connect.configureAiStepChannel",
                                "agent.connect.configureAiStepCredentials",
                                "agent.connect.configureAiStepModel",
                            ].map((key, index) => (
                                <li key={key} className="flex items-start gap-2.5">
                                    <span
                                        className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-semibold"
                                        style={{ background: theme.node.stroke, color: theme.node.text }}
                                    >
                                        {index + 1}
                                    </span>
                                    <span>{t(key)}</span>
                                </li>
                            ))}
                        </ol>
                    </div>
                    <Button className="mt-5" type="primary" icon={<Settings2 className="size-4" />} onClick={onOpenConfig}>
                        {t("agent.connect.openAiConfig")}
                    </Button>
                </>
            )}
        </div>
    );
}
