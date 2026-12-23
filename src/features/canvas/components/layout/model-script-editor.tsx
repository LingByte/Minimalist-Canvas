import { javascript } from "@codemirror/lang-javascript";
import CodeMirror from "@uiw/react-codemirror";
import { App, Button, Image, Input, Modal } from "antd";
import { Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { saveBlobAs } from "@canvas/lib/save-file";
import { isTauri } from "@canvas/services/fs-store";
import { CONNECTION_TEST_TIMEOUT_MS, defaultConnectionPrompt, testModelConnection, type ModelConnectionMedia, type ModelConnectionTestResult } from "@canvas/services/api/test-model-connection";
import { formatModelCallError, getPluginTemplates, type PluginRequestStart } from "@canvas/services/api/model-plugin";
import type { ApiCallFormat, ModelCapability } from "@canvas/stores/use-config-store";

function isDarkMode() {
    return typeof document !== "undefined" && document.documentElement.classList.contains("dark");
}

function tokenValue(value?: number) {
    return typeof value === "number" ? String(value) : "—";
}

function useMediaSrc(item: ModelConnectionMedia) {
    const [src, setSrc] = useState(item.src || "");
    useEffect(() => {
        if (item.src) {
            setSrc(item.src);
            return;
        }
        if (!item.blob) {
            setSrc("");
            return;
        }
        const next = URL.createObjectURL(item.blob);
        setSrc(next);
        return () => URL.revokeObjectURL(next);
    }, [item.blob, item.src]);
    return src;
}

function ConnectionMediaPreview({
    item,
    onDownload,
}: {
    item: ModelConnectionMedia;
    onDownload: (item: ModelConnectionMedia) => void;
}) {
    const { t } = useTranslation();
    const src = useMediaSrc(item);
    if (!src) return null;
    return (
        <div className="overflow-hidden rounded-lg border border-stone-200 bg-white dark:border-stone-700 dark:bg-stone-950">
            {item.kind === "image" ? (
                <Image src={src} alt={item.filename} className="max-h-56 w-full object-contain" />
            ) : (
                <video src={src} controls playsInline className="max-h-56 w-full bg-black" />
            )}
            <div className="flex items-center justify-end border-t border-stone-100 px-2 py-1.5 dark:border-stone-800">
                <Button size="small" icon={<Download className="size-3.5" />} onClick={() => onDownload(item)}>
                    {t("common.download")}
                </Button>
            </div>
        </div>
    );
}

export function ModelScriptEditor({
    open,
    capability,
    modelName,
    value,
    channel,
    onSave,
    onClose,
}: {
    open: boolean;
    capability: ModelCapability;
    modelName: string;
    value: string;
    channel: { baseUrl: string; apiKey: string; apiFormat: ApiCallFormat; id?: string; name?: string };
    onSave: (script: string) => void;
    onClose: () => void;
}) {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const [draft, setDraft] = useState(value);
    const [prompt, setPrompt] = useState(defaultConnectionPrompt(capability));
    const [testing, setTesting] = useState(false);
    const [elapsedSec, setElapsedSec] = useState(0);
    const [requestInfo, setRequestInfo] = useState<PluginRequestStart | null>(null);
    const [streamed, setStreamed] = useState("");
    const [result, setResult] = useState<ModelConnectionTestResult | null>(null);
    const [error, setError] = useState("");
    const abortRef = useRef<AbortController | null>(null);
    const stoppedByUserRef = useRef(false);

    useEffect(() => {
        if (!open) {
            abortRef.current?.abort();
            return;
        }
        setDraft(value);
        setPrompt(defaultConnectionPrompt(capability));
        setTesting(false);
        setElapsedSec(0);
        setRequestInfo(null);
        setStreamed("");
        setResult(null);
        setError("");
    }, [capability, open, value]);

    useEffect(() => {
        if (!testing) return;
        const startedAt = Date.now();
        setElapsedSec(0);
        const timer = window.setInterval(() => setElapsedSec(Math.floor((Date.now() - startedAt) / 1000)), 250);
        return () => window.clearInterval(timer);
    }, [testing]);

    const templates = getPluginTemplates()[capability];

    const downloadMedia = async (item: ModelConnectionMedia) => {
        const payload = item.blob || item.src;
        if (!payload) return;
        try {
            const path = await saveBlobAs(payload, item.filename);
            if (isTauri() && !path) {
                message.info(t("common.downloadCanceled"));
                return;
            }
            message.success(t("common.downloaded"));
        } catch (caught) {
            message.error(caught instanceof Error ? caught.message : t("config.scriptEditor.downloadFailed"));
        }
    };

    const runTest = async () => {
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        stoppedByUserRef.current = false;
        setTesting(true);
        setElapsedSec(0);
        setRequestInfo(null);
        setStreamed("");
        setResult(null);
        setError("");
        try {
            const next = await testModelConnection({
                channel,
                modelName,
                capability,
                script: draft,
                prompt,
                signal: controller.signal,
                onDelta: (text) => setStreamed(text),
                onRequestStart: (info) => setRequestInfo(info),
            });
            setResult(next);
        } catch (caught) {
            if ((caught as { name?: string })?.name === "AbortError") {
                if (stoppedByUserRef.current) setError(t("config.scriptEditor.testStopped"));
                return;
            }
            setError(formatModelCallError(caught instanceof Error ? caught.message : String(caught)));
        } finally {
            setTesting(false);
        }
    };

    return (
        <Modal
            open={open}
            title={
                <div>
                    <div className="text-base font-semibold">
                        {t(`config.channelEditor.capabilities.${capability}`)}
                        {modelName ? ` - ${modelName}` : ""}
                    </div>
                    <div className="mt-1 text-xs font-normal text-stone-500">{t("config.scriptEditor.description")}</div>
                </div>
            }
            width={860}
            centered
            onCancel={() => {
                abortRef.current?.abort();
                onClose();
            }}
            styles={{ body: { padding: 0 } }}
            footer={
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                        {templates.map((template) => (
                            <Button key={template.label} size="small" onClick={() => setDraft(template.script)}>
                                {t("config.scriptEditor.insertTemplate", { name: template.label })}
                            </Button>
                        ))}
                        <Button size="small" danger onClick={() => setDraft("")}>
                            {t("config.scriptEditor.restoreDefault")}
                        </Button>
                    </div>
                    <div className="flex items-center gap-2">
                        <Button onClick={onClose}>{t("common.cancel")}</Button>
                        <Button
                            type="primary"
                            onClick={() => {
                                onSave(draft.trim());
                                onClose();
                            }}
                        >
                            {t("common.save")}
                        </Button>
                    </div>
                </div>
            }
        >
            <div className="h-[52vh] min-h-[360px] overflow-hidden border-t border-stone-200 bg-white dark:border-stone-800 dark:bg-stone-950">
                <CodeMirror
                    value={draft}
                    onChange={setDraft}
                    height="100%"
                    theme={isDarkMode() ? "dark" : "light"}
                    extensions={[javascript()]}
                    placeholder={t("config.scriptEditor.placeholder")}
                    style={{ height: "100%", fontSize: 13 }}
                    className="h-full [&_.cm-editor]:h-full [&_.cm-gutters]:border-none [&_.cm-scroller]:overflow-auto"
                />
            </div>
            <div className="max-h-[42vh] space-y-3 overflow-y-auto border-t border-stone-200 px-4 py-3 dark:border-stone-800">
                <div className="flex flex-wrap items-end gap-2">
                    <label className="min-w-0 flex-1">
                        <span className="mb-1 block text-xs font-medium text-stone-500">{t("config.scriptEditor.testPrompt")}</span>
                        <Input.TextArea
                            rows={2}
                            value={prompt}
                            disabled={testing}
                            onChange={(event) => setPrompt(event.target.value)}
                            placeholder={defaultConnectionPrompt(capability)}
                        />
                    </label>
                    {testing ? (
                        <Button
                            onClick={() => {
                                stoppedByUserRef.current = true;
                                abortRef.current?.abort();
                                setTesting(false);
                            }}
                        >
                            {t("config.scriptEditor.stopTest")}
                        </Button>
                    ) : (
                        <Button type="primary" onClick={() => void runTest()}>
                            {t("config.scriptEditor.testConnection")}
                        </Button>
                    )}
                </div>
                {testing ? (
                    <div className="space-y-1 text-xs text-stone-500 dark:text-stone-400">
                        <p>{t("config.scriptEditor.testRunning", { seconds: elapsedSec, minutes: Math.round(CONNECTION_TEST_TIMEOUT_MS / 60_000) })}</p>
                        <p>{requestInfo ? t("config.scriptEditor.testSent", { method: requestInfo.method, url: requestInfo.url }) : t("config.scriptEditor.testPreparing")}</p>
                    </div>
                ) : null}
                {testing && streamed ? (
                    <pre className="max-h-24 overflow-auto whitespace-pre-wrap rounded-lg bg-stone-50 px-3 py-2 text-xs text-stone-600 dark:bg-stone-900 dark:text-stone-300">
                        {streamed}
                    </pre>
                ) : null}
                {error ? <p className="text-xs text-red-600 dark:text-red-400">{error}</p> : null}
                {result ? (
                    <div className="rounded-lg border border-stone-200 bg-stone-50/80 px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900/50">
                        <div className="font-medium text-emerald-700 dark:text-emerald-400">
                            {t("config.scriptEditor.testOk", { ms: result.durationMs })}
                        </div>
                        {result.usage ? (
                            <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-stone-600 sm:grid-cols-5 dark:text-stone-300">
                                <span>
                                    {t("config.scriptEditor.inputTokens")} {tokenValue(result.usage.inputTokens)}
                                </span>
                                <span>
                                    {t("config.scriptEditor.outputTokens")} {tokenValue(result.usage.outputTokens)}
                                </span>
                                <span>
                                    {t("config.scriptEditor.cacheReadTokens")} {tokenValue(result.usage.cacheReadTokens)}
                                </span>
                                <span>
                                    {t("config.scriptEditor.cacheWriteTokens")} {tokenValue(result.usage.cacheWriteTokens)}
                                </span>
                                <span>
                                    {t("config.scriptEditor.totalTokens")} {tokenValue(result.usage.totalTokens)}
                                </span>
                            </div>
                        ) : null}
                        {result.usage?.estimated ? (
                            <p className="mt-1 text-stone-400">{t("config.scriptEditor.tokensEstimated")}</p>
                        ) : null}
                        {result.media?.length ? (
                            <div className="mt-2 grid gap-2 sm:grid-cols-2">
                                {result.media.map((item) => (
                                    <ConnectionMediaPreview key={`${item.kind}-${item.filename}`} item={item} onDownload={(next) => void downloadMedia(next)} />
                                ))}
                            </div>
                        ) : result.preview ? (
                            <p className="mt-2 whitespace-pre-wrap text-stone-600 dark:text-stone-300">{result.preview}</p>
                        ) : null}
                    </div>
                ) : null}
            </div>
        </Modal>
    );
}
