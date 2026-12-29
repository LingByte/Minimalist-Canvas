export type SpotlightRect = {
    top: number;
    left: number;
    width: number;
    height: number;
};

/** Which edge of the card carries the arrow. */
export type ArrowSide = "top" | "bottom" | "left" | "right";

export type CardPlacement = {
    top: number;
    left: number;
    width: number;
    arrow: { side: ArrowSide; offset: number } | null;
};

export const CARD_WIDTH = 360;
export const CARD_GAP = 14;
export const CARD_FALLBACK_HEIGHT = 210;
const VIEWPORT_MARGIN = 12;
const ARROW_INSET = 24;

function clamp(value: number, min: number, max: number) {
    return Math.max(min, Math.min(value, max));
}

function padForTarget(width: number, height: number) {
    if (width <= 48 && height <= 48) return 4;
    if (width >= 280) return 6;
    return 5;
}

function isVisible(rect: DOMRect) {
    if (rect.width < 2 || rect.height < 2) return false;
    // Skip off-screen mounts during modal enter.
    return rect.bottom >= 0 && rect.top <= window.innerHeight && rect.right >= 0 && rect.left <= window.innerWidth;
}

export function findTourTarget(selectors: readonly string[] | undefined): HTMLElement | null {
    if (!selectors?.length || typeof document === "undefined") return null;
    for (const selector of selectors) {
        for (const el of document.querySelectorAll<HTMLElement>(selector)) {
            if (isVisible(el.getBoundingClientRect())) return el;
        }
    }
    return null;
}

export function readTargetRect(el: HTMLElement | null): SpotlightRect | null {
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (!isVisible(rect)) return null;
    const pad = padForTarget(rect.width, rect.height);
    let top = Math.max(4, rect.top - pad);
    const left = Math.max(4, rect.left - pad);
    const right = Math.min(window.innerWidth - 4, rect.right + pad);
    let bottom = Math.min(window.innerHeight - 4, rect.bottom + pad);
    // Tall panels scroll inside the modal; keep the spotlight within the visible area.
    for (let parent = el.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        if (parent.scrollHeight <= parent.clientHeight || !/auto|scroll/.test(getComputedStyle(parent).overflowY)) continue;
        const box = parent.getBoundingClientRect();
        top = Math.max(top, box.top - pad);
        bottom = Math.min(bottom, box.bottom + pad);
    }
    return { top, left, width: Math.max(8, right - left), height: Math.max(8, bottom - top) };
}

export function sameRect(a: SpotlightRect | null, b: SpotlightRect | null) {
    if (a === b) return true;
    if (!a || !b) return false;
    return a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height;
}

export function placeCard(
    rect: SpotlightRect | null,
    cardHeight: number,
    vw: number,
    vh: number,
    bias?: "below",
): CardPlacement {
    const width = Math.min(CARD_WIDTH, vw - VIEWPORT_MARGIN * 2);
    const clampLeft = (left: number) => clamp(left, VIEWPORT_MARGIN, vw - width - VIEWPORT_MARGIN);
    const clampTop = (top: number) => clamp(top, VIEWPORT_MARGIN, vh - cardHeight - VIEWPORT_MARGIN);

    if (!rect) {
        return { top: clampTop((vh - cardHeight) / 2.4), left: clampLeft((vw - width) / 2), width, arrow: null };
    }

    const bottom = rect.top + rect.height;
    const right = rect.left + rect.width;
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const spaceAbove = rect.top - VIEWPORT_MARGIN;
    const spaceBelow = vh - bottom - VIEWPORT_MARGIN;
    const spaceLeft = rect.left - VIEWPORT_MARGIN;
    const spaceRight = vw - right - VIEWPORT_MARGIN;
    const needY = cardHeight + CARD_GAP;
    const needX = width + CARD_GAP;
    const wideTarget = rect.width >= 220;
    const horizontalLeft = clampLeft(wideTarget ? rect.left : centerX - width / 2);
    // On wide rows the arrow sits near the leading edge, under the row's label.
    const arrowX = wideTarget ? 40 : clamp(centerX - horizontalLeft, ARROW_INSET, width - ARROW_INSET);

    const vertical = (side: "top" | "bottom"): CardPlacement => ({
        top: side === "top" ? bottom + CARD_GAP : rect.top - CARD_GAP - cardHeight,
        left: horizontalLeft,
        width,
        arrow: { side, offset: arrowX },
    });
    const horizontal = (side: "left" | "right"): CardPlacement => {
        const top = clampTop(centerY - cardHeight / 2);
        return {
            top,
            left: side === "left" ? right + CARD_GAP : rect.left - CARD_GAP - width,
            width,
            arrow: { side, offset: clamp(centerY - top, ARROW_INSET, Math.max(ARROW_INSET, cardHeight - ARROW_INSET)) },
        };
    };

    if (spaceBelow >= needY) return vertical("top");
    if (spaceAbove >= needY) return vertical("bottom");
    if (!bias && spaceRight >= needX) return horizontal("left");
    if (!bias && spaceLeft >= needX) return horizontal("right");

    // Nowhere fits (tall panel): dock at its lower trailing corner so the first fields stay visible.
    return {
        top: clampTop(bottom - cardHeight - VIEWPORT_MARGIN),
        left: clampLeft(right - width - VIEWPORT_MARGIN),
        width,
        arrow: null,
    };
}
