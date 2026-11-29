import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Space, Tag, Tooltip, message } from "antd";
import { Pause, Play, RotateCcw, Moon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { CanvasTheme } from "@canvas/lib/canvas-theme";
import {
    createTauriHarnessFileStore,
    buildHarnessEnvironment,
    isScheduleDaemonRunning,
    loadCrewModelMapFromFiles,
    loadCrewModelMapLocal,
    pauseScheduleDaemon,
    readScheduleJob,
    registerScheduleDaemonEnv,
    resumeScheduleDaemon,
    retryScheduleDaemon,
    startScheduleDaemonLoop,
    stopScheduleDaemonLoop,
    subscribeScheduleDaemon,
    syncOvernightRelaunch,
    type CrewModelMap,
    type ScheduleDaemonJob,
} from "@canvas/lib/creative-harness";
import { CREW_ROSTER, type CrewRoleId } from "@canvas/lib/creative-harness/crew/roles";
import { collectProfileSkillGuidance } from "@canvas/lib/agent/project-workspace-skills";
import {
    encodeChannelModel,
    guessCapability,
    selectableModelsByCapability,
    useConfigStore,
    useEffectiveConfig,
} from "@canvas/stores/use-config-store";
import { useBuiltinSkillStore } from "@canvas/stores/use-builtin-skill-store";
import { isTauri } from "@canvas/services/fs-store";

/**
 * Overnight schedule host: waits for model, hot-swaps env without aborting
 * in-flight chapters, shows pause/resume/retry. Soft-stop on unmount keeps
 * the env builder so keepAlive jobs can continue after remount.
 */
export function ScheduleDaemonHost({
    projectId,
    theme,
}: {
    projectId: string;
    theme: CanvasTheme;
}) {
    const { t } = useTranslation();
    const config = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const builtinSkills = useBuiltinSkillStore((s) => s.skills);
    const [job, setJob] = useState<ScheduleDaemonJob | null>(null);
    const crewModelsRef = useRef<CrewModelMap>(loadCrewModelMapLocal(projectId));
    const readyRef = useRef(false);
    const textModelRef = useRef("");
    const configRef = useRef(config);
    const skillsRef = useRef(builtinSkills);

    const textModels = useMemo(() => {
        const listed = selectableModelsByCapability(config, "text");
        if (listed.length) return listed;
        return config.channels.flatMap((channel) =>
            channel.models
                .filter((model) => model.capability === "text" || guessCapability(model.name) === "text")
                .map((model) => encodeChannelModel(channel.id, model.name)),
        );
    }, [config]);
    const textModel = useMemo(() => {
        if (config.textModel && textModels.includes(config.textModel)) return config.textModel;
        if (config.model && textModels.includes(config.model)) return config.model;
        return textModels[0] || "";
    }, [config.model, config.textModel, textModels]);
    const ready = Boolean(textModel) && isAiConfigReady(config, textModel);

    readyRef.current = ready;
    textModelRef.current = textModel;
    configRef.current = config;
    skillsRef.current = builtinSkills;

    // Refresh crew model routing when project changes or files update.
    useEffect(() => {
        crewModelsRef.current = loadCrewModelMapLocal(projectId);
        const files = createTauriHarnessFileStore(projectId);
        void loadCrewModelMapFromFiles(files)
            .then((map) => {
                if (map && Object.keys(map).length) crewModelsRef.current = map;
            })
            .catch(() => undefined);
    }, [projectId]);

    useEffect(() => {
        if (!isTauri() || !projectId) return;

        const files = createTauriHarnessFileStore(projectId);
        const skillsForRole = (role: CrewRoleId) => {
            const pack = CREW_ROSTER.find((item) => item.id === role);
            return collectProfileSkillGuidance(skillsRef.current, pack?.skillIds || []);
        };

        registerScheduleDaemonEnv(projectId, async () => {
            if (!readyRef.current || !textModelRef.current) return null;
            return buildHarnessEnvironment({
                projectId,
                files,
                config: { ...configRef.current, model: textModelRef.current, textModel: textModelRef.current },
                crewModels: crewModelsRef.current,
                skillsForRole,
            });
        });

        const unsub = subscribeScheduleDaemon(projectId, setJob);
        void readScheduleJob(files).then((current) => {
            setJob(current);
            if (!current || current.remaining <= 0) return;
            // Stuck "running" after crash → resume. Do NOT auto-retry failed.
            if (
                current.status === "queued" ||
                current.status === "running" ||
                current.status === "waiting_model"
            ) {
                if (!isScheduleDaemonRunning(projectId)) startScheduleDaemonLoop(projectId);
            }
        });

        return () => {
            unsub();
            // Soft-stop only — keep env builder so in-flight / remount / app-level host can continue.
            stopScheduleDaemonLoop(projectId, false);
        };
    }, [projectId]);

    // When model becomes ready, kick the loop if a job is waiting.
    useEffect(() => {
        if (!ready || !job) return;
        if (job.status === "waiting_model" || (job.status === "queued" && job.remaining > 0)) {
            if (!isScheduleDaemonRunning(projectId)) startScheduleDaemonLoop(projectId);
        }
    }, [ready, job, projectId]);

    const showBar =
        Boolean(job) &&
        job!.status !== "done" &&
        job!.status !== "aborted" &&
        (job!.remaining > 0 || job!.status === "failed" || job!.status === "paused");
    if (!job || !showBar) {
        return null;
    }

    const statusColor =
        job.status === "running"
            ? "processing"
            : job.status === "paused"
              ? "default"
              : job.status === "failed"
                ? "error"
                : job.status === "waiting_model"
                  ? "warning"
                  : "blue";

    const onPause = async () => {
        const files = createTauriHarnessFileStore(projectId);
        const next = await pauseScheduleDaemon(files, projectId);
        if (next) setJob(next);
        message.info(t("agent.creative.schedulePaused"));
    };
    const onResume = async () => {
        const files = createTauriHarnessFileStore(projectId);
        const next = await resumeScheduleDaemon(files, projectId);
        if (next) setJob(next);
        message.success(t("agent.creative.scheduleResumed"));
    };
    const onRetry = async () => {
        const files = createTauriHarnessFileStore(projectId);
        const next = await retryScheduleDaemon(files, projectId);
        if (next) setJob(next);
        message.success(t("agent.creative.scheduleRetried"));
    };

    return (
        <div
            className="pointer-events-auto fixed bottom-3 left-1/2 z-[80] flex -translate-x-1/2 items-center gap-2 rounded-full border px-3 py-1.5 text-xs shadow-lg backdrop-blur"
            style={{
                borderColor: `${theme.node.stroke}99`,
                background: theme.toolbar.panel,
                color: theme.node.text,
            }}
        >
            <Moon className="size-3.5 opacity-70" />
            <Tag color={statusColor} className="m-0 text-[10px]">
                {t(`agent.creative.scheduleStatus.${job.status}`, { defaultValue: job.status })}
            </Tag>
            <span className="opacity-80">
                {job.done}/{job.total}
                {job.retryCount ? ` · retry ${job.retryCount}` : ""}
            </span>
            {job.lastError ? (
                <Tooltip title={job.lastError}>
                    <span className="max-w-[10rem] truncate opacity-60">{job.lastError}</span>
                </Tooltip>
            ) : null}
            <Space size={4}>
                {job.status === "paused" ? (
                    <Button type="text" size="small" icon={<Play className="size-3" />} onClick={() => void onResume()} />
                ) : (
                    <Button type="text" size="small" icon={<Pause className="size-3" />} onClick={() => void onPause()} />
                )}
                {job.status === "failed" ? (
                    <Button type="text" size="small" icon={<RotateCcw className="size-3" />} onClick={() => void onRetry()} />
                ) : null}
            </Space>
        </div>
    );
}

/** Call when enqueueing overnight daemon to install/remove macOS relaunch agent. */
export async function ensureOvernightRelaunch(projectId: string, job: ScheduleDaemonJob) {
    if (!isTauri()) return;
    const files = createTauriHarnessFileStore(projectId);
    const intervalMinutes = Math.max(5, Math.round((job.intervalMs || 30 * 60_000) / 60_000));
    await syncOvernightRelaunch(files, {
        enabled: Boolean(job.keepAlive) && job.remaining > 0 && job.status !== "done" && job.status !== "aborted" && job.status !== "failed",
        intervalMinutes,
        projectId,
    });
}
