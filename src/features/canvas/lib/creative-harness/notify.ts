/** Project notify config + real outbound push (webhook / Feishu / WeCom). */

import type { HarnessEnvironment } from "./contracts";

export const NOTIFY_CONFIG_PATH = ".minimalist/harness/notify.json";

export type NotifyChannel = "webhook" | "feishu" | "wecom";

export type NotifyConfig = {
    channel?: NotifyChannel;
    webhookUrl: string;
    events?: string[];
    secret?: string;
    /** Feishu signed bot secret (optional). WeCom group bots usually omit this. */
    signSecret?: string;
};

export type NotifyEvent =
    | "chapter-complete"
    | "pipeline-error"
    | "critical-pause"
    | "schedule-done"
    | "schedule-paused";

export type NotifyPayload = {
    event: NotifyEvent | string;
    title: string;
    body: string;
    projectId?: string;
    chapter?: number;
    at?: string;
    meta?: Record<string, unknown>;
};

export async function readNotifyConfig(files: HarnessEnvironment["files"]): Promise<NotifyConfig | null> {
    if (!(await files.exists(NOTIFY_CONFIG_PATH))) return null;
    try {
        const raw = JSON.parse(await files.readText(NOTIFY_CONFIG_PATH)) as NotifyConfig;
        if (!raw?.webhookUrl?.startsWith("http")) return null;
        return raw;
    } catch {
        return null;
    }
}

export function eventEnabled(cfg: NotifyConfig, event: string): boolean {
    const list = cfg.events?.length ? cfg.events : ["chapter-complete", "pipeline-error", "critical-pause"];
    return list.includes(event) || list.includes("*");
}

async function feishuSign(secret: string): Promise<{ timestamp: string; sign: string }> {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const key = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
    );
    const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}\n${secret}`));
    const bytes = new Uint8Array(sig);
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    return { timestamp, sign: btoa(bin) };
}

async function buildBody(cfg: NotifyConfig, payload: NotifyPayload): Promise<string> {
    const channel = cfg.channel || inferChannel(cfg.webhookUrl);
    const text = [`【${payload.title}】`, payload.body, payload.chapter != null ? `章：${payload.chapter}` : "", payload.at || new Date().toISOString()]
        .filter(Boolean)
        .join("\n");

    if (channel === "feishu") {
        const base: Record<string, unknown> = { msg_type: "text", content: { text } };
        if (cfg.signSecret) {
            const { timestamp, sign } = await feishuSign(cfg.signSecret);
            base.timestamp = timestamp;
            base.sign = sign;
        }
        return JSON.stringify(base);
    }
    if (channel === "wecom") {
        return JSON.stringify({ msgtype: "text", text: { content: text } });
    }
    return JSON.stringify({
        event: payload.event,
        title: payload.title,
        body: payload.body,
        projectId: payload.projectId,
        chapter: payload.chapter,
        at: payload.at || new Date().toISOString(),
        meta: payload.meta || {},
        ...(cfg.secret ? { secret: cfg.secret } : {}),
    });
}

function inferChannel(url: string): NotifyChannel {
    if (/feishu\.cn|larksuite\.com/i.test(url)) return "feishu";
    if (/qyapi\.weixin\.qq\.com/i.test(url)) return "wecom";
    return "webhook";
}

export type NotifyDispatchResult = { ok: boolean; skipped?: boolean; status?: number; error?: string };

/** Fire-and-forget safe: never throws to callers; returns outcome for logs. */
export async function dispatchNotify(
    files: HarnessEnvironment["files"],
    payload: NotifyPayload,
): Promise<NotifyDispatchResult> {
    const cfg = await readNotifyConfig(files);
    if (!cfg) return { ok: false, skipped: true, error: "no notify.json" };
    if (!eventEnabled(cfg, payload.event)) return { ok: false, skipped: true, error: `event ${payload.event} disabled` };

    try {
        const res = await fetch(cfg.webhookUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: await buildBody(cfg, payload),
            signal: AbortSignal.timeout(12_000),
        });
        if (!res.ok) {
            return { ok: false, status: res.status, error: `HTTP ${res.status}` };
        }
        return { ok: true, status: res.status };
    } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
}
