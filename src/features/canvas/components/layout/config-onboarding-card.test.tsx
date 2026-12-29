import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConfigOnboardingCard } from "./config-onboarding-card";
import { CARD_GAP, placeCard } from "./config-onboarding-layout";

afterEach(cleanup);

function setup(stepIndex: number, pending = false) {
    const handlers = { onNext: vi.fn(), onPrev: vi.fn(), onFinish: vi.fn() };
    render(<ConfigOnboardingCard stepIndex={stepIndex} arrow={null} pending={pending} {...handlers} />);
    const button = (name: string) => screen.queryByRole("button", { name: `config.onboarding.${name}` });
    return { ...handlers, button };
}

describe("ConfigOnboardingCard", () => {
    it("hides back on the first step and wires next and skip", () => {
        const { button, onNext, onFinish } = setup(0);
        expect(button("back")).toBeNull();
        fireEvent.click(button("next")!);
        fireEvent.click(button("skip")!);
        expect(onNext).toHaveBeenCalledOnce();
        expect(onFinish).toHaveBeenCalledOnce();
    });

    it("navigates with buttons and arrow keys", () => {
        const { button, onNext, onPrev } = setup(2);
        fireEvent.click(button("back")!);
        fireEvent.keyDown(button("next")!, { key: "ArrowLeft" });
        fireEvent.keyDown(button("next")!, { key: "ArrowRight" });
        expect(onPrev).toHaveBeenCalledTimes(2);
        expect(onNext).toHaveBeenCalledOnce();
    });

    it("ignores navigation while the next target is pending", () => {
        const { button, onNext, onPrev } = setup(2, true);
        fireEvent.click(button("next")!);
        fireEvent.click(button("back")!);
        expect(onNext).not.toHaveBeenCalled();
        expect(onPrev).not.toHaveBeenCalled();
    });

    it("finishes on the last step", () => {
        const { button, onNext, onFinish } = setup(6);
        expect(button("skip")).toBeNull();
        fireEvent.click(button("finish")!);
        expect(onFinish).toHaveBeenCalledOnce();
        expect(onNext).not.toHaveBeenCalled();
    });
});

describe("placeCard", () => {
    it("places the card below, above, or beside the target", () => {
        expect(placeCard({ top: 100, left: 200, width: 600, height: 60 }, 200, 1280, 800, "below")).toMatchObject({
            top: 160 + CARD_GAP,
            left: 200,
            arrow: { side: "top" },
        });
        expect(placeCard({ top: 750, left: 4, width: 40, height: 40 }, 200, 1280, 800)).toMatchObject({
            top: 750 - CARD_GAP - 200,
            left: 12,
            arrow: { side: "bottom" },
        });
        expect(placeCard({ top: 100, left: 100, width: 100, height: 600 }, 200, 1280, 800).arrow?.side).toBe("left");
    });

    it("docks without an arrow when the target fills the viewport", () => {
        const placed = placeCard({ top: 100, left: 100, width: 900, height: 600 }, 200, 1280, 800, "below");
        expect(placed.arrow).toBeNull();
        expect(placed.top + 200).toBeLessThanOrEqual(700);
    });

    it("fits narrow viewports", () => {
        expect(placeCard(null, 200, 320, 600)).toMatchObject({ left: 12, width: 296, arrow: null });
    });
});
