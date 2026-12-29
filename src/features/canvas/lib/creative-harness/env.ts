import type { AgentRetryHandler } from "@canvas/services/api/agent-request-retry";
import { encodeChannelModel, type AiConfig } from "@canvas/stores/use-config-store";

import type { HarnessEnvironment, HarnessFileStore, HarnessImageResult, LlmComplete } from "./contracts";
import type { SubAgentEvent } from "./crew/events";
import { resolveCrewModel, type CrewModelMap } from "./crew/model-routing";
import type { CrewRoleId } from "./crew/roles";
import { createHarnessLlm } from "./llm";

function dataUrlToBytes(dataUrl: string): Uint8Array | null {
    const m = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
    if (!m) return null;
    const binary = atob(m[2]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

export function buildHarnessEnvironment(input: {
    projectId: string;
    files: HarnessFileStore;
    config: AiConfig;
    signal?: AbortSignal;
    crewModels?: CrewModelMap;
    skillsForRole?: (role: CrewRoleId) => string;
    onSubAgent?: (event: SubAgentEvent) => void;
    onStage?: HarnessEnvironment["onStage"];
    onRetry?: AgentRetryHandler;
}): HarnessEnvironment {
    const fallbackModel = input.config.textModel || input.config.model;
    const modelCatalog = (input.config.channels || []).flatMap((channel) =>
        channel.models.map((model) => encodeChannelModel(channel.id, model.name)),
    );
    const llmForRole = (role: CrewRoleId, onDelta?: (text: string) => void): LlmComplete => {
        const model = resolveCrewModel(input.crewModels, role, fallbackModel);
        return createHarnessLlm({ ...input.config, model, textModel: model }, { onDelta, onRetry: input.onRetry });
    };

    const generateImage = async (prompt: string, signal?: AbortSignal): Promise<HarnessImageResult | null> => {
        if (!input.config.imageModel && !input.config.model) return null;
        try {
            const { requestGeneration } = await import("@canvas/services/api/image");
            const images = await requestGeneration(input.config, prompt, {
                signal: signal || input.signal,
                generationSource: "workbench",
            });
            const first = images[0];
            if (!first?.dataUrl) return null;
            return { dataUrl: first.dataUrl, relativeHint: "cover.png" };
        } catch (error) {
            console.warn("[creative-harness] generateImage failed", error);
            return null;
        }
    };

    return {
        projectId: input.projectId,
        files: input.files,
        llm: createHarnessLlm(input.config, { onRetry: input.onRetry }),
        llmForRole,
        skillsForRole: input.skillsForRole,
        onSubAgent: input.onSubAgent,
        onStage: input.onStage,
        signal: input.signal,
        crewModels: input.crewModels,
        modelCatalog,
        generateImage,
    };
}

export async function persistCoverImage(
    files: HarnessFileStore,
    relativePath: string,
    dataUrl: string,
): Promise<string[]> {
    const written: string[] = [];
    const bytes = dataUrlToBytes(dataUrl);
    if (bytes && files.writeBytes) {
        await files.writeBytes(relativePath, bytes);
        written.push(relativePath);
    }
    const sidecar = relativePath.replace(/\.[^.]+$/, "") + ".dataurl.txt";
    await files.writeText(sidecar, dataUrl.slice(0, 200) + (dataUrl.length > 200 ? `… (${dataUrl.length} chars)` : ""));
    written.push(sidecar);
    await files.writeText(
        relativePath.replace(/\.[^.]+$/, "") + ".meta.json",
        JSON.stringify({ path: relativePath, bytes: bytes?.byteLength || 0, at: new Date().toISOString() }, null, 2),
    );
    written.push(relativePath.replace(/\.[^.]+$/, "") + ".meta.json");
    return written;
}
