import { requestBuiltinAgentChatTurn } from "@canvas/services/api/builtin-agent-chat";
import type { AiConfig } from "@canvas/stores/use-config-store";

import type { LlmComplete } from "./contracts";

export function createHarnessLlm(config: AiConfig, options?: { onDelta?: (text: string) => void }): LlmComplete {
    return async ({ system, user, signal }) => {
        const turn = await requestBuiltinAgentChatTurn(
            config,
            [
                { role: "system", content: system },
                { role: "user", content: user },
            ],
            [],
            (text) => options?.onDelta?.(text),
            { signal, toolChoice: "auto" },
        );
        return turn.content || "";
    };
}
