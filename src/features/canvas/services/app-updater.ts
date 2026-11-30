import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { getVersion } from "@tauri-apps/api/app";
import { t } from "i18next";
import { toast } from "sonner";

import { openExternal } from "@/lib/open-external";
import { isTauri } from "@canvas/services/fs-store";

const AUTO_CHECK_DELAY_MS = 4000;
export const RELEASES_LATEST_URL =
    "https://github.com/LingByte/Minimalist-Canvas/releases/latest";

/** Tauri throws this when latest.json has no package for the running OS/arch. */
export function isMissingPlatformError(error: unknown) {
    return /None of the fallback platforms|was not found in the response `platforms`/i.test(
        formatUpdaterError(error, "")
    );
}

/** Tauri / plugin errors are often plain strings or opaque objects, not `Error`. */
export function formatUpdaterError(error: unknown, fallback: string) {
    if (error instanceof Error && error.message.trim()) return error.message.trim();
    if (typeof error === "string" && error.trim()) return error.trim();
    if (error && typeof error === "object") {
        const record = error as Record<string, unknown>;
        for (const key of ["message", "error", "msg", "description"] as const) {
            const value = record[key];
            if (typeof value === "string" && value.trim()) return value.trim();
        }
        try {
            const json = JSON.stringify(error);
            if (json && json !== "{}" && json !== "null") return json;
        } catch {
            /* ignore */
        }
    }
    const text = String(error ?? "").trim();
    if (text && text !== "[object Object]") return text;
    return fallback;
}

let checking = false;
let autoCheckTimer: number | null = null;
/** Version already prompted this session — don't re-toast on repeated checks. */
let promptedVersion = "";

/** Current installed version ("0.1.6"), or null outside Tauri. */
export async function appVersion(): Promise<string | null> {
    if (!isTauri()) return null;
    try {
        return await getVersion();
    } catch {
        return null;
    }
}

/**
 * One auto check after entering the workbench (not the marketing landing).
 * Safe to call repeatedly — only the first successful schedule runs.
 */
export function scheduleAutoUpdateCheck() {
    if (!isTauri() || autoCheckTimer !== null) return;
    autoCheckTimer = window.setTimeout(() => {
        autoCheckTimer = null;
        void checkForAppUpdate();
    }, AUTO_CHECK_DELAY_MS);
}

function openReleasesAction() {
    return {
        label: t("version.openReleases"),
        onClick: () => void openExternal(RELEASES_LATEST_URL),
    };
}

/** Check GitHub latest.json; prompts a toast with an install action when a newer release exists. */
export async function checkForAppUpdate(options?: { manual?: boolean }) {
    if (!isTauri() || checking) return;
    checking = true;
    try {
        const update = await check();
        if (!update || update.version === promptedVersion) {
            if (!update && options?.manual) toast.success(t("version.upToDate"));
            return;
        }
        promptedVersion = update.version;
        toast(t("version.updateAvailable", { version: update.version }), {
            id: "app-update",
            duration: Infinity,
            action: {
                label: t("version.updateNow"),
                onClick: () => void downloadAndInstall(update),
            },
        });
    } catch (error) {
        if (isMissingPlatformError(error)) {
            // Current latest.json may only list Windows; macOS needs app+dmg in CI.
            console.warn("[updater] no package for this platform in latest.json", error);
            if (options?.manual) {
                toast.message(t("version.noPlatformUpdate"), {
                    action: openReleasesAction(),
                });
            }
            return;
        }
        console.error("[updater] check failed", error);
        if (options?.manual) {
            toast.error(t("version.updateFailed"), {
                description: formatUpdaterError(error, ""),
                action: openReleasesAction(),
            });
        }
    } finally {
        checking = false;
    }
}

async function downloadAndInstall(update: Update) {
    const toastId = "app-update-download";
    let total = 0;
    let downloaded = 0;
    toast.loading(t("version.downloading"), { id: toastId });
    try {
        await update.downloadAndInstall((event) => {
            if (event.event === "Started") {
                total = event.data.contentLength ?? 0;
            } else if (event.event === "Progress") {
                downloaded += event.data.chunkLength;
                if (total > 0) {
                    const percent = Math.min(99, Math.floor((downloaded / total) * 100));
                    toast.loading(t("version.downloadingPercent", { percent }), { id: toastId });
                }
            }
        });
        toast.dismiss(toastId);
        toast(t("version.updateReady"), {
            id: "app-update-ready",
            duration: Infinity,
            action: { label: t("version.relaunch"), onClick: () => void relaunch() },
        });
    } catch (error) {
        console.error("[updater] download/install failed", error);
        const reason = formatUpdaterError(error, t("version.installFailed"));
        toast.error(t("version.installFailed"), {
            id: toastId,
            description: reason,
            duration: 16000,
            action: openReleasesAction(),
        });
    }
}
