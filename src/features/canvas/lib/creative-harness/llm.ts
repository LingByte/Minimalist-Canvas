import { agentErrorMessage, isRetryableAgentError, withAgentRetry, type AgentRetryHandler } from "@canvas/services/api/agent-request-retry";
import { requestBuiltinAgentChatTurn } from "@canvas/services/api/builtin-agent-chat";
import type { AiConfig } from "@canvas/stores/use-config-store";

import type { LlmComplete } from "./contracts";
import { isHarnessCancelError } from "./harness-errors";

/**
 * Upstream and transport failures get another attempt. Cancellation, bad credentials,
 * exhausted quota, oversized input and truncated output need a different fix.
 */
export function isRetryableLlmError(error: unknown): boolean {
    return !isHarnessCancelError(agentErrorMessage(error)) && isRetryableAgentError(error);
}

export function createHarnessLlm(
    config: AiConfig,
    options?: { onDelta?: (text: string) => void; onRetry?: AgentRetryHandler; retries?: number; baseDelayMs?: number },
): LlmComplete {
    return ({ system, user, signal, maxTokens }) =>
        withAgentRetry(
            async () => {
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
            },
            {
                signal,
                retries: options?.retries,
                baseDelayMs: options?.baseDelayMs,
                onRetry: options?.onRetry,
                shouldRetry: isRetryableLlmError,
                abortError: () => new Error("action_cancelled"),
            },
        );
}
