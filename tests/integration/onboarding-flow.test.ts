import { beforeEach, describe, expect, it } from "vitest";

import {
    CONFIG_ONBOARDING_STEPS,
    clearConfigOnboardingSeen,
    currentOnboardingStep,
    hasSeenConfigOnboarding,
    useConfigOnboardingStore,
} from "@canvas/stores/use-config-onboarding-store";

/**
 * Integration: onboarding store + step list contract used by ConfigOnboardingTour.
 */
describe("integration: config onboarding flow", () => {
    beforeEach(() => {
        clearConfigOnboardingSeen();
        useConfigOnboardingStore.setState({
            active: false,
            stepIndex: 0,
            forceTab: null,
            forceEditingChannelId: null,
        });
    });

    it("covers the shipped 7-step path without retention/logs", () => {
        expect(CONFIG_ONBOARDING_STEPS).toEqual([
            "welcome",
            "settings",
            "channels",
            "baseUrl",
            "apiKey",
            "preferences",
            "done",
        ]);
        expect(CONFIG_ONBOARDING_STEPS).not.toContain("retention");
        expect(CONFIG_ONBOARDING_STEPS).not.toContain("generationLogs");

        useConfigOnboardingStore.getState().start();
        const visited: string[] = [];
        while (useConfigOnboardingStore.getState().active) {
            const { stepIndex } = useConfigOnboardingStore.getState();
            visited.push(currentOnboardingStep(stepIndex));
            useConfigOnboardingStore.getState().next();
        }
        expect(visited).toEqual(CONFIG_ONBOARDING_STEPS);
        expect(hasSeenConfigOnboarding()).toBe(true);
    });
});
