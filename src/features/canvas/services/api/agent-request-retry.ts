/** Shared retry policy for model requests made by the built-in agent and its crew. */

export const AGENT_MAX_RETRIES = 3;
export const AGENT_RETRY_BASE_DELAY_MS = 1000;

export type AgentRetryStatus = { attempt: number; maxRetries: number; error: string };
/** `null` once a request that needed retries has settled. */
export type AgentRetryHandler = (status: AgentRetryStatus | null) => void;

const httpStatus = new WeakMap<object, number>();
const retriesSpent = new WeakMap<object, number>();

export function agentHttpError(message: string, status: number): Error {
    const error = new Error(message);
    httpStatus.set(error, status);
    return error;
}

export function agentErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error ?? "");
}

export function agentRetriesSpent(error: unknown): number {
    return error && typeof error === "object" ? retriesSpent.get(error) || 0 : 0;
}

function statusOf(error: unknown) {
    return error && typeof error === "object" ? httpStatus.get(error) || 0 : 0;
}

const TRANSIENT =
    /\b(?:408|429|5\d\d)\b|internal server error|bad gateway|service unavailable|overloaded|rate.?limit|too many requests|load failed|decoding response body|error sending request|fetch failed|failed to fetch|network|econn|etimedout|socket hang up|time[d ]?out|connection (?:reset|closed|refused|aborted|was lost)|temporarily|try again|upstream|超时|繁忙|稍后|限流|上游|负载|饱和|无可用渠道/i;

/** Failures that resending the same request cannot fix. */
const PERMANENT =
    /^output_truncated|^action_cancelled|^abort(?:ed|error)?$|the operation was aborted|fetch is aborted|unauthori[sz]ed|authentication|(?:invalid|incorrect|missing)[ _-]?(?:api[ _-]?key|token)|api[ _-]?key (?:is )?(?:invalid|not valid)|insufficient[ _](?:quota|balance|credits?|funds)|credit balance|context[ _]length|context window|prompt is too long|maximum context|input is too long|无效的令牌|令牌(?:无效|已过期|状态不可用)|(?:api ?key|密钥)(?:无效|错误)|鉴权失败|无权访问|无权限|余额不足|额度(?:不足|已用尽)|欠费|上下文(?:长度)?超/i;

export function isTransientAgentError(error: unknown): boolean {
    const status = statusOf(error);
    if (status) return status === 408 || status === 409 || status === 425 || status === 429 || status >= 500;
    return TRANSIENT.test(agentErrorMessage(error));
}

export function isRetryableAgentError(error: unknown): boolean {
    if (error && typeof error === "object" && (error as { name?: string }).name === "AbortError") return false;
    const status = statusOf(error);
    if (status === 401 || status === 402 || status === 413) return false;
    return !PERMANENT.test(agentErrorMessage(error).trim());
}

const TOOL_PROTOCOL = /tool|function.?call|not support|unsupported|invalid/i;
const TOOL_REJECTED =
    /tool.?choice|(?:not support|unsupported|不支持)[^.]{0,40}(?:tool|function)|(?:tool|function)[^.]{0,60}(?:not support|unsupported|不支持)/i;

/** The provider rejected tool calling itself, so a different request shape may work. */
export function isToolProtocolError(error: unknown): boolean {
    const message = agentErrorMessage(error);
    if (!isRetryableAgentError(error) || !TOOL_PROTOCOL.test(message)) return false;
    return !isTransientAgentError(error) || TOOL_REJECTED.test(message);
}

export async function withAgentRetry<T>(
    request: () => Promise<T>,
    options: {
        signal?: AbortSignal;
        retries?: number;
        baseDelayMs?: number;
        shouldRetry?: (error: unknown) => boolean;
        onRetry?: AgentRetryHandler;
        abortError?: () => Error;
    } = {},
): Promise<T> {
    const { signal, onRetry } = options;
    const maxRetries = Math.max(0, options.retries ?? AGENT_MAX_RETRIES);
    const baseDelayMs = Math.max(0, options.baseDelayMs ?? AGENT_RETRY_BASE_DELAY_MS);
    const shouldRetry = options.shouldRetry || isRetryableAgentError;
    let attempt = 0;
    try {
        for (;;) {
            try {
                return await request();
            } catch (error) {
                if (signal?.aborted) throw error;
                if (attempt >= maxRetries || !shouldRetry(error)) {
                    if (attempt && error && typeof error === "object") retriesSpent.set(error, attempt);
                    throw error;
                }
                attempt += 1;
                onRetry?.({ attempt, maxRetries, error: agentErrorMessage(error) });
                await waitForRetry(baseDelayMs * 2 ** (attempt - 1), signal, options.abortError);
            }
        }
    } finally {
        if (attempt) onRetry?.(null);
    }
}

/** Backoff that a stop click can interrupt. */
function waitForRetry(ms: number, signal?: AbortSignal, abortError?: () => Error): Promise<void> {
    const cancelled = () => abortError?.() || new DOMException("Aborted", "AbortError");
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(cancelled());
            return;
        }
        const onAbort = () => {
            clearTimeout(timer);
            reject(cancelled());
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
        }, ms);
        signal?.addEventListener("abort", onAbort, { once: true });
    });
}
