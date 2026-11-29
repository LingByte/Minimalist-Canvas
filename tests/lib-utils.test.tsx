import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { cn } from "@canvas/lib/utils";

function Chip({ active }: { active: boolean }) {
    return (
        <span data-testid="chip" className={cn("chip", active && "is-active")}>
            chip
        </span>
    );
}

describe("Testing Library smoke", () => {
    it("merges class names and renders", () => {
        expect(cn("a", false && "b", "c")).toBe("a c");
        render(<Chip active />);
        expect(screen.getByTestId("chip")).toHaveClass("is-active");
        expect(screen.getByText("chip")).toBeInTheDocument();
    });
});
