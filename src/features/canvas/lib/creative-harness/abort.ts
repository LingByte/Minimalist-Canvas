import type { HarnessEnvironment } from "./contracts";

export class HarnessAbortedError extends Error {
    constructor(detail = "aborted") {
        super(detail);
        this.name = "HarnessAbortedError";
    }
}

export function throwIfAborted(env: Pick<HarnessEnvironment, "signal">, detail = "Action cancelled"): void {
    if (env.signal?.aborted) throw new HarnessAbortedError(detail);
}
