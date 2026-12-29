import { ArrowRight, Cable, Check, Compass, KeyRound, Link2, Settings2, SlidersHorizontal, type LucideIcon } from "lucide-react";
import { useEffect, useRef, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";

import { CONFIG_ONBOARDING_STEPS, currentOnboardingStep, type ConfigOnboardingStepId } from "@canvas/stores/use-config-onboarding-store";

import type { CardPlacement } from "./config-onboarding-layout";

const STEP_ICON: Record<ConfigOnboardingStepId, LucideIcon> = {
    welcome: Compass,
    settings: SlidersHorizontal,
    channels: Cable,
    baseUrl: Link2,
    apiKey: KeyRound,
    preferences: Settings2,
    done: Check,
};

type ConfigOnboardingCardProps = {
    stepIndex: number;
    arrow: CardPlacement["arrow"];
    /** True while the next target is being measured. */
    pending?: boolean;
    onNext: () => void;
    onPrev: () => void;
    onFinish: () => void;
};

export function ConfigOnboardingCard({ stepIndex, arrow, pending = false, onNext, onPrev, onFinish }: ConfigOnboardingCardProps) {
    const { t } = useTranslation();
    const primaryRef = useRef<HTMLButtonElement>(null);
    const restoreFocus = useRef(false);

    const total = CONFIG_ONBOARDING_STEPS.length;
    const stepId = currentOnboardingStep(stepIndex);
    const isFirst = stepIndex === 0;
    const isLast = stepIndex === total - 1;
    const Icon = STEP_ICON[stepId];
    const progressLabel = t("config.onboarding.progress", { current: stepIndex + 1, total });

    useEffect(() => {
        if (restoreFocus.current && isFirst) primaryRef.current?.focus({ preventScroll: true });
        restoreFocus.current = false;
    }, [isFirst]);

    const goNext = () => {
        if (pending) return;
        if (isLast) onFinish();
        else onNext();
    };
    const goPrev = () => {
        if (pending || isFirst) return;
        restoreFocus.current = stepIndex === 1 && document.activeElement?.getAttribute("data-action") === "prev";
        onPrev();
    };

    const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key === "ArrowRight" && !isLast) {
            event.preventDefault();
            goNext();
        } else if (event.key === "ArrowLeft") {
            event.preventDefault();
            goPrev();
        }
    };

    return (
        <div
            className="mc-tour-card"
            data-step={stepId}
            data-pending={pending || undefined}
            onKeyDown={onKeyDown}
        >
            {arrow ? (
                <span
                    aria-hidden
                    className="mc-tour-arrow"
                    data-side={arrow.side}
                    style={arrow.side === "top" || arrow.side === "bottom" ? { left: arrow.offset } : { top: arrow.offset }}
                />
            ) : null}

            <header className="mc-tour-header">
                <span className="mc-tour-icon" aria-hidden>
                    <Icon size={16} strokeWidth={2} />
                </span>
                <span className="mc-tour-count">{progressLabel}</span>
                {!isLast ? (
                    <button type="button" className="mc-tour-btn mc-tour-skip" onClick={onFinish}>
                        {t("config.onboarding.skip")}
                    </button>
                ) : null}
            </header>

            <div aria-live="polite">
                <div key={stepId} className="mc-tour-content">
                    <h2 className="mc-tour-title">{t(`config.onboarding.steps.${stepId}.title`)}</h2>
                    <p className="mc-tour-body">{t(`config.onboarding.steps.${stepId}.body`)}</p>
                </div>
            </div>

            <footer className="mc-tour-footer">
                <div className="mc-tour-dots" aria-hidden>
                    {CONFIG_ONBOARDING_STEPS.map((id, index) => (
                        <span key={id} className="mc-tour-dot" data-state={index < stepIndex ? "done" : index === stepIndex ? "current" : "todo"} />
                    ))}
                </div>
                <div className="mc-tour-actions">
                    {!isFirst ? (
                        <button type="button" data-action="prev" className="mc-tour-btn mc-tour-prev" aria-disabled={pending} onClick={goPrev}>
                            {t("config.onboarding.back")}
                        </button>
                    ) : null}
                    <button ref={primaryRef} type="button" className="mc-tour-btn mc-tour-next" aria-disabled={pending} onClick={goNext}>
                        {t(isLast ? "config.onboarding.finish" : "config.onboarding.next")}
                        {!isLast ? <ArrowRight size={14} strokeWidth={2.2} aria-hidden /> : null}
                    </button>
                </div>
            </footer>
        </div>
    );
}
