import { requestBuiltinAgentChatTurn } from "@canvas/services/api/builtin-agent-chat";
import type { AiConfig } from "@canvas/stores/use-config-store";

import type { LlmComplete } from "./contracts";
import { isHarnessCancelError } from "./harness-errors";

/**
 * Errors worth another attempt: transport faults and provider-side capacity. Never bad
 * input, cancellation, or a truncated (but complete) response — those need a different fix.
 */
const TRANSIENT_LLM_ERROR =
    /\b5\d\d\b|\b429\b|internal server error|service unavailable|overloaded|rate limit|decoding response body|error sending request|fetch failed|network(?: error)?|ECONNRESET|ECONNREFUSED|ETIMEDOUT|socket hang up|timeout|timed out|connection (?:reset|closed|refused|aborted)|temporarily unavailable/i;

export function isTransientLlmError(detail: string): boolean {
    if (detail.startsWith("output_truncated")) return false;
    if (isHarnessCancelError(detail)) return false;
    return TRANSIENT_LLM_ERROR.test(detail);
}

export function createHarnessLlm(
    config: AiConfig,
    options?: { onDelta?: (text: string) => void; retries?: number; baseDelayMs?: number },
): LlmComplete {
    const maxRetries = Math.max(0, options?.retries ?? 2);
    const baseDelayMs = Math.max(0, options?.baseDelayMs ?? 1000);
    return async ({ system, user, signal, maxTokens }) => {
        for (let attempt = 0; ; attempt += 1) {
            try {
                const turn = await requestBuiltinAgentChatTurn(
                    config,
                    [
                        { role: "system", content: system },
                        { role: "user", content: user },
                    ],
                    [],
                    (text) => options?.onDelta?.(text),
                    { signal, toolChoice: "auto", maxTokens },
                );
                return turn.content || "";
            } catch (error) {
                const detail = error instanceof Error ? error.message : String(error);
                if (signal?.aborted || isHarnessCancelError(detail)) throw error;
                if (attempt >= maxRetries || !isTransientLlmError(detail)) throw error;
                await waitForRetry(baseDelayMs * 2 ** attempt, signal);
            }
        }
    };
}

/** Exponential backoff that a stop click can interrupt. */
function waitForRetry(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new Error("action_cancelled"));
            return;
        }
        const onAbort = () => {
            clearTimeout(timer);
            reject(new Error("action_cancelled"));
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
        }, ms);
        signal?.addEventListener("abort", onAbort, { once: true });
    });
}
