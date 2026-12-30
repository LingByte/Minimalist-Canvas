import { useEffect, useState } from "react";
import { Image } from "antd";
import { Film, ImageOff, LoaderCircle } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
    explainProductionImageFailure,
    resolveProductionImagePreview,
    resolveProductionVideoUrl,
    type ProductionImageFailReason,
} from "@canvas/lib/production/production-media";
import { cn } from "@canvas/lib/utils";

export function useResolvedProductionImage(storageKey?: string, fallback = "") {
    const [src, setSrc] = useState(fallback);
    useEffect(() => {
        let cancelled = false;
        void resolveProductionImagePreview(storageKey, fallback).then((preview) => {
            if (!cancelled) setSrc(preview.src || fallback);
        });
        return () => {
            cancelled = true;
        };
    }, [fallback, storageKey]);
    return src;
}

export function useResolvedProductionVideo(storageKey?: string, fallback = "") {
    const [src, setSrc] = useState(fallback);
    useEffect(() => {
        let cancelled = false;
        void resolveProductionVideoUrl(storageKey, fallback).then((url) => {
            if (!cancelled) setSrc(url || fallback);
        });
        return () => {
            cancelled = true;
        };
    }, [fallback, storageKey]);
    return src;
}

function imageFailText(
    reason: ProductionImageFailReason,
    t: (key: string, opts?: Record<string, unknown>) => string,
) {
    if (reason.code === "empty") return t("productionStudio.media.empty");
    if (reason.code === "decode") return t("productionStudio.media.decode");
    if (reason.code === "local-missing") return t("productionStudio.media.localMissing");
    if (reason.code === "local-missing-remote") {
        return reason.status
            ? t("productionStudio.media.localMissingRemoteStatus", { status: reason.status })
            : t("productionStudio.media.localMissingRemote");
    }
    return reason.status ? t("productionStudio.media.remoteStatus", { status: reason.status }) : t("productionStudio.media.remote");
}

export function ProductionImage(props: {
    storageKey?: string;
    url?: string;
    alt?: string;
    className?: string;
    width?: number | string;
    height?: number | string;
    preview?: boolean;
    compact?: boolean;
}) {
    const { t } = useTranslation();
    const [src, setSrc] = useState(props.url || "");
    const [localMissing, setLocalMissing] = useState(false);
    const [reason, setReason] = useState("");
    const compact = props.compact ?? false;

    useEffect(() => {
        let cancelled = false;
        setReason("");
        void resolveProductionImagePreview(props.storageKey, props.url || "").then((preview) => {
            if (cancelled) return;
            setSrc(preview.src || "");
            setLocalMissing(preview.localMissing);
            if (!preview.src) {
                void explainProductionImageFailure({
                    storageKey: props.storageKey,
                    fallback: props.url,
                    src: preview.src,
                    localMissing: preview.localMissing,
                }).then((fail) => {
                    if (!cancelled) setReason(imageFailText(fail, t));
                });
            }
        });
        return () => {
            cancelled = true;
        };
    }, [props.storageKey, props.url, t]);

    const fail = (nextSrc = src) => {
        setReason(
            imageFailText(
                {
                    code: nextSrc.startsWith("blob:") || nextSrc.startsWith("data:")
                        ? "decode"
                        : localMissing || props.storageKey
                          ? "local-missing-remote"
                          : "remote",
                },
                t,
            ),
        );
        void explainProductionImageFailure({
            storageKey: props.storageKey,
            fallback: props.url,
            src: nextSrc,
            localMissing,
        }).then((failReason) => setReason(imageFailText(failReason, t)));
    };

    if (!src || reason) {
        const text = reason || t("productionStudio.media.loading");
        return (
            <div
                className={cn(
                    "flex flex-col items-center justify-center gap-1 bg-stone-100 px-2 text-center text-stone-500 dark:bg-stone-900 dark:text-stone-400",
                    compact ? "size-full min-h-8" : "min-h-24 w-full",
                    props.className,
                )}
                title={text}
            >
                {reason ? <ImageOff className={compact ? "size-3.5" : "size-6"} /> : <LoaderCircle className={compact ? "size-3.5 animate-spin" : "size-5 animate-spin"} />}
                {compact ? null : <p className="max-w-[18rem] text-xs leading-5">{text}</p>}
            </div>
        );
    }

    return (
        <Image
            src={src}
            alt={props.alt || ""}
            width={props.width}
            height={props.height}
            className={cn("object-contain", props.className)}
            preview={props.preview ?? true}
            onError={() => fail(src)}
        />
    );
}

export function ProductionVideo(props: {
    storageKey?: string;
    url?: string;
    className?: string;
    emptyLabel: string;
    loading?: boolean;
    loadingLabel?: string;
}) {
    const src = useResolvedProductionVideo(props.storageKey, props.url || "");
    if (src) {
        return <video className={cn("aspect-video w-full rounded-xl bg-black object-contain", props.className)} src={src} controls preload="metadata" />;
    }
    return (
        <div
            className={cn(
                "flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-xl border border-stone-200 bg-stone-100 text-xs text-stone-500 dark:border-stone-700 dark:bg-stone-900",
                props.className,
            )}
        >
            {props.loading ? <LoaderCircle className="size-5 animate-spin" /> : <Film className="size-6" />}
            <span>{props.loading ? props.loadingLabel || props.emptyLabel : props.emptyLabel}</span>
        </div>
    );
}
