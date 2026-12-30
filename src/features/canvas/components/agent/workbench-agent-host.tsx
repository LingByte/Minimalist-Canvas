import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";

import i18n from "@canvas/i18n";
import { isAnyImageBatchRunning, startWorkbenchImageBatch } from "@canvas/services/workbench-image-generation";
import { isWorkbenchVideoRunning, startWorkbenchVideoGeneration } from "@canvas/services/workbench-video-generation";
import { useConfigStore } from "@canvas/stores/use-config-store";
import { useWorkbenchAgentStore, type WorkbenchCommand } from "@canvas/stores/use-workbench-agent-store";

function isImageWorkbenchPath(pathname: string) {
    return pathname === "/image" || pathname.startsWith("/image/");
}

function isVideoWorkbenchPath(pathname: string) {
    return pathname === "/video" || pathname.startsWith("/video/");
}

/** Consume Agent workbench commands when the matching studio page is not mounted, without changing routes. */
export function WorkbenchAgentHost() {
    const { pathname } = useLocation();
    const imageCommand = useWorkbenchAgentStore((state) => state.imageCommand);
    const videoCommand = useWorkbenchAgentStore((state) => state.videoCommand);
    const processedImageRef = useRef(0);
    const processedVideoRef = useRef(0);

    useEffect(() => {
        if (isImageWorkbenchPath(pathname)) return;
        if (!imageCommand?.run || imageCommand.nonce === processedImageRef.current) return;
        processedImageRef.current = imageCommand.nonce;
        useWorkbenchAgentStore.getState().clearImageCommand();
        void runImageCommand(imageCommand);
    }, [imageCommand, pathname]);

    useEffect(() => {
        if (isVideoWorkbenchPath(pathname)) return;
        if (!videoCommand?.run || videoCommand.nonce === processedVideoRef.current) return;
        processedVideoRef.current = videoCommand.nonce;
        useWorkbenchAgentStore.getState().clearVideoCommand();
        void runVideoCommand(videoCommand);
    }, [videoCommand, pathname]);

    return null;
}

async function runImageCommand(command: WorkbenchCommand) {
    const updateTask = useWorkbenchAgentStore.getState().updateTask;
    const fail = (error: string) => {
        if (command.taskId) updateTask(command.taskId, { status: "failed", error });
    };
    const prompt = command.prompt?.trim() || "";
    if (!prompt) {
        fail(i18n.t("imageWorkbench.promptRequired"));
        return;
    }
    if (isAnyImageBatchRunning()) {
        fail(i18n.t("imageWorkbench.busy"));
        return;
    }
    const { config, isAiConfigReady } = useConfigStore.getState();
    const model = config.imageModel || config.model;
    if (!isAiConfigReady(config, model)) {
        fail(i18n.t("imageWorkbench.configIncomplete"));
        return;
    }
    if (command.taskId) updateTask(command.taskId, { status: "running", error: undefined });
    const count = Math.max(1, Math.min(10, Number(config.count) || 1));
    try {
        const { promise } = startWorkbenchImageBatch({
            prompt,
            model,
            config: { ...config, model, count: "1" },
            references: [],
            count,
        });
        const progress = await promise;
        if (command.taskId) {
            updateTask(command.taskId, {
                status: progress.successCount ? "succeeded" : "failed",
                successCount: progress.successCount,
                failCount: progress.failCount,
                error: progress.successCount ? undefined : progress.results.find((item) => item.error)?.error || i18n.t("workbench.generationFailed"),
            });
        }
    } catch (error) {
        fail(error instanceof Error ? error.message : i18n.t("workbench.generationFailed"));
    }
}

async function runVideoCommand(command: WorkbenchCommand) {
    const updateTask = useWorkbenchAgentStore.getState().updateTask;
    const fail = (error: string) => {
        if (command.taskId) updateTask(command.taskId, { status: "failed", error });
    };
    const prompt = command.prompt?.trim() || "";
    if (!prompt) {
        fail(i18n.t("videoWorkbench.promptRequired"));
        return;
    }
    if (isWorkbenchVideoRunning()) {
        fail(i18n.t("videoWorkbench.busy"));
        return;
    }
    const { config, isAiConfigReady } = useConfigStore.getState();
    const model = config.videoModel || config.model;
    if (!isAiConfigReady(config, model)) {
        fail(i18n.t("videoWorkbench.configIncomplete"));
        return;
    }
    if (command.taskId) updateTask(command.taskId, { status: "running", error: undefined });
    try {
        await startWorkbenchVideoGeneration({ prompt, config, model });
        if (command.taskId) updateTask(command.taskId, { status: "succeeded", successCount: 1, failCount: 0, error: undefined });
    } catch (error) {
        fail(error instanceof Error ? error.message : i18n.t("workbench.generationFailed"));
    }
}
