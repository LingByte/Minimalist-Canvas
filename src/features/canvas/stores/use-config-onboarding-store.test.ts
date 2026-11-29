import { beforeEach, describe, expect, it } from "vitest";

import {
    CONFIG_ONBOARDING_STEPS,
    CONFIG_ONBOARDING_STORAGE_KEY,
    clearConfigOnboardingSeen,
    currentOnboardingStep,
    hasSeenConfigOnboarding,
    markConfigOnboardingSeen,
    useConfigOnboardingStore,
} from "./use-config-onboarding-store";

describe("use-config-onboarding-store", () => {
    beforeEach(() => {
        clearConfigOnboardingSeen();
        useConfigOnboardingStore.setState({
            active: false,
            stepIndex: 0,
            forceTab: null,
            forceEditingChannelId: null,
        });
    });

    it("tracks seen flag in localStorage", () => {
        expect(hasSeenConfigOnboarding()).toBe(false);
        markConfigOnboardingSeen();
        expect(localStorage.getItem(CONFIG_ONBOARDING_STORAGE_KEY)).toBe("1");
        expect(hasSeenConfigOnboarding()).toBe(true);
    });

    it("walks steps forward and stops on the last next", () => {
        const store = useConfigOnboardingStore.getState();
        store.start();
        expect(useConfigOnboardingStore.getState().active).toBe(true);
        expect(currentOnboardingStep(0)).toBe("welcome");

        for (let i = 0; i < CONFIG_ONBOARDING_STEPS.length - 1; i += 1) {
            useConfigOnboardingStore.getState().next();
        }
        expect(useConfigOnboardingStore.getState().stepIndex).toBe(CONFIG_ONBOARDING_STEPS.length - 1);

        useConfigOnboardingStore.getState().next();
        expect(useConfigOnboardingStore.getState().active).toBe(false);
        expect(hasSeenConfigOnboarding()).toBe(true);
    });

    it("supports goTo / prev / force tab", () => {
        const store = useConfigOnboardingStore.getState();
        store.start();
        store.goTo("channels");
        expect(currentOnboardingStep(useConfigOnboardingStore.getState().stepIndex)).toBe("channels");
        store.prev();
        expect(currentOnboardingStep(useConfigOnboardingStore.getState().stepIndex)).toBe("settings");
        store.setForceTab("preferences");
        expect(useConfigOnboardingStore.getState().forceTab).toBe("preferences");
    });
});
