import { useEffect, useState } from "react";

/** True only after `ready` and a minimum hold (keeps splash readable on fast loads). */
export function useMinimumReady(ready: boolean, minMs = 2000, resetKey?: string | number) {
    const [held, setHeld] = useState(minMs <= 0);

    useEffect(() => {
        if (minMs <= 0) {
            setHeld(true);
            return;
        }
        setHeld(false);
        const id = window.setTimeout(() => setHeld(true), minMs);
        return () => window.clearTimeout(id);
    }, [minMs, resetKey]);

    return ready && held;
}
