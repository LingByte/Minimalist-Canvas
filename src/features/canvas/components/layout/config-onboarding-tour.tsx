import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { useConfigStore } from "@canvas/stores/use-config-store";
import {
    CONFIG_ONBOARDING_STORAGE_KEY,
    currentOnboardingStep,
    hasSeenConfigOnboarding,
    useConfigOnboardingStore,
    type ConfigOnboardingStepId,
} from "@canvas/stores/use-config-onboarding-store";

import { ConfigOnboardingCard } from "./config-onboarding-card";
import { CARD_FALLBACK_HEIGHT, findTourTarget, placeCard, readTargetRect, sameRect, type SpotlightRect } from "./config-onboarding-layout";
import "./config-onboarding-tour.css";

/** The step currently on screen; it lags the store until the next target is measured. */
type TourFrame = {
    stepIndex: number;
    rect: SpotlightRect | null;
};

/**
 * Concrete anchors only. Fallbacks are tried in order when the primary
 * node is still mounting (modal / drawer animation).
 */
const STEP_TARGET: Partial<Record<ConfigOnboardingStepId, readonly string[]>> = {
    settings: ['[data-tour="config-settings-button"]'],
    channels: ['[data-tour="config-channel-item"]', '[data-tour="config-channels-panel"]'],
    baseUrl: ['[data-tour="config-channel-base-url"]'],
    apiKey: ['[data-tour="config-channel-api-key"]'],
    preferences: ['[data-tour="config-preferences-panel"]', '[data-tour="config-tab-preferences"]'],
};

/** Modal / drawer form rows: keep the tip under the field, not off to the side. */
const STEP_CARD_BIAS: Partial<Record<ConfigOnboardingStepId, "below">> = {
    channels: "below",
    baseUrl: "below",
    apiKey: "below",
    preferences: "below",
};

/** Wait for modal / drawer enter animations before measuring. */
const STEP_DELAY: Partial<Record<ConfigOnboardingStepId, number>> = {
    settings: 40,
    channels: 280,
    baseUrl: 420,
    apiKey: 420,
    preferences: 280,
};

/** Console chrome with tools sidebar or a canvas project — not marketing landing. */
function isConsolePath(pathname: string) {
    if (pathname === "/" || pathname === "/home" || pathname === "/changelog") return false;
    if (/^\/canvas(?:\/|$)/.test(pathname)) return true;
    const slug = pathname.split("/").filter(Boolean)[0];
    return Boolean(slug);
}

export function ConfigOnboardingTour() {
    const { t } = useTranslation();
    const { pathname, search } = useLocation();
    const active = useConfigOnboardingStore((state) => state.active);
    const stepIndex = useConfigOnboardingStore((state) => state.stepIndex);
    const start = useConfigOnboardingStore((state) => state.start);
    const stop = useConfigOnboardingStore((state) => state.stop);
    const next = useConfigOnboardingStore((state) => state.next);
    const prev = useConfigOnboardingStore((state) => state.prev);
    const setForceTab = useConfigOnboardingStore((state) => state.setForceTab);
    const setForceEditingChannelId = useConfigOnboardingStore((state) => state.setForceEditingChannelId);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const setConfigDialogOpen = useConfigStore((state) => state.setConfigDialogOpen);
    const channels = useConfigStore((state) => state.config.channels);
    const [frame, setFrame] = useState<TourFrame | null>(null);
    const [viewport, setViewport] = useState({ width: 0, height: 0 });
    const [cardHeight, setCardHeight] = useState(CARD_FALLBACK_HEIGHT);
    const cardRef = useRef<HTMLDivElement>(null);

    const stepId = currentOnboardingStep(stepIndex);
    const inConsole = isConsolePath(pathname);
    const forceTour = new URLSearchParams(search).get("configTour") === "1";

    useEffect(() => {
        if (!inConsole || active) return;
        if (!forceTour && hasSeenConfigOnboarding()) return;
        if (forceTour) {
            try {
                window.localStorage.removeItem(CONFIG_ONBOARDING_STORAGE_KEY);
            } catch {
                // ignore
            }
        }
        const timer = window.setTimeout(() => start(), forceTour ? 200 : 900);
        return () => window.clearTimeout(timer);
    }, [active, forceTour, inConsole, start]);

    useEffect(() => {
        if (!active) return;

        if (stepId === "welcome" || stepId === "settings") {
            setForceTab(null);
            setForceEditingChannelId(null);
            setConfigDialogOpen(false);
            return;
        }

        if (stepId === "channels") {
            openConfigDialog(false, "channels");
            setForceTab("channels");
            setForceEditingChannelId(null);
            return;
        }

        if (stepId === "baseUrl" || stepId === "apiKey") {
            const channelId = channels[0]?.id || "";
            openConfigDialog(false, "channels");
            setForceTab("channels");
            setForceEditingChannelId(channelId || null);
            return;
        }

        if (stepId === "preferences") {
            openConfigDialog(false, "preferences");
            setForceTab("preferences");
            setForceEditingChannelId(null);
            return;
        }

        if (stepId === "done") {
            setForceEditingChannelId(null);
            setForceTab(null);
        }
    }, [active, channels, openConfigDialog, setConfigDialogOpen, setForceEditingChannelId, setForceTab, stepId]);

    useLayoutEffect(() => {
        if (!active) {
            setFrame(null);
            return;
        }

        const selectors = STEP_TARGET[stepId];
        let timer = 0;
        let tries = 0;
        let settled = false;

        const show = (rect: SpotlightRect | null) => {
            settled = true;
            setFrame({ stepIndex, rect });
        };

        const measure = () => {
            if (!selectors?.length) {
                show(null);
                return;
            }
            const first = selectors.map((selector) => document.querySelector(selector)).find(Boolean);
            first?.scrollIntoView({ block: "nearest", inline: "nearest" });
            const rect = readTargetRect(findTourTarget(selectors));
            if (rect) {
                show(rect);
                return;
            }
            tries += 1;
            if (tries < (stepId === "settings" ? 10 : 40)) {
                timer = window.setTimeout(measure, 50);
                return;
            }
            show(null);
        };

        const sync = () => {
            const width = window.innerWidth;
            const height = window.innerHeight;
            setViewport((current) => (current.width === width && current.height === height ? current : { width, height }));
            if (!settled || !selectors?.length) return;
            const rect = readTargetRect(findTourTarget(selectors));
            setFrame((current) => (current && !sameRect(current.rect, rect) ? { ...current, rect } : current));
        };

        sync();
        timer = window.setTimeout(measure, STEP_DELAY[stepId] ?? 0);
        // Follow targets that keep moving after the first measurement (drawer slide-in, late content).
        const tracker = selectors?.length ? window.setInterval(sync, 250) : 0;
        window.addEventListener("resize", sync);
        window.addEventListener("scroll", sync, true);
        return () => {
            window.clearTimeout(timer);
            window.clearInterval(tracker);
            window.removeEventListener("resize", sync);
            window.removeEventListener("scroll", sync, true);
        };
    }, [active, stepId, stepIndex]);

    const mounted = active && frame !== null;
    useLayoutEffect(() => {
        const node = cardRef.current;
        if (!mounted || !node) return;
        const apply = () => {
            if (node.offsetHeight > 0) setCardHeight(node.offsetHeight);
        };
        apply();
        const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(apply) : null;
        observer?.observe(node);
        return () => observer?.disconnect();
    }, [mounted, frame?.stepIndex]);

    useEffect(() => {
        if (!active || stepId !== "settings") return;
        const onClick = (event: MouseEvent) => {
            if (event.target instanceof Element && event.target.closest('[data-tour="config-settings-button"]')) next();
        };
        document.addEventListener("click", onClick, true);
        return () => document.removeEventListener("click", onClick, true);
    }, [active, next, stepId]);

    const finish = () => {
        setConfigDialogOpen(false);
        setForceTab(null);
        setForceEditingChannelId(null);
        stop(true);
    };

    if (!active || !frame || typeof document === "undefined") return null;

    const { rect } = frame;
    const placement = placeCard(rect, cardHeight, viewport.width, viewport.height, STEP_CARD_BIAS[currentOnboardingStep(frame.stepIndex)]);

    return createPortal(
        <div className="mc-tour" role="dialog" aria-modal="true" aria-label={t("config.onboarding.aria")}>
            {rect ? (
                <>
                    {/* Transparent blockers leave a real clickable hole over the target. */}
                    <div className="mc-tour-blocker" style={{ inset: `0 0 auto 0`, height: rect.top }} />
                    <div className="mc-tour-blocker" style={{ inset: `${rect.top + rect.height}px 0 0 0` }} />
                    <div className="mc-tour-blocker" style={{ top: rect.top, left: 0, width: rect.left, height: rect.height }} />
                    <div className="mc-tour-blocker" style={{ top: rect.top, left: rect.left + rect.width, right: 0, height: rect.height }} />
                    <div className="mc-tour-spotlight" style={{ ...rect, borderRadius: rect.width <= 48 ? 10 : 12 }} />
                </>
            ) : (
                <div className="mc-tour-mask" />
            )}

            <div ref={cardRef} className="mc-tour-anchor" style={{ top: placement.top, left: placement.left, width: placement.width }}>
                <ConfigOnboardingCard
                    stepIndex={frame.stepIndex}
                    arrow={placement.arrow}
                    pending={frame.stepIndex !== stepIndex}
                    onNext={next}
                    onPrev={prev}
                    onFinish={finish}
                />
            </div>
        </div>,
        document.body,
    );
}
