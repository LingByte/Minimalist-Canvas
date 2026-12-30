import { useEffect, useState } from "react";
import { Image } from "antd";
import { Film, LoaderCircle } from "lucide-react";

import { resolveProductionImageUrl, resolveProductionVideoUrl } from "@canvas/lib/production/production-media";
import { cn } from "@canvas/lib/utils";

export function useResolvedProductionImage(storageKey?: string, fallback = "") {
    const [src, setSrc] = useState(fallback);
    useEffect(() => {
        let cancelled = false;
        void resolveProductionImageUrl(storageKey, fallback).then((url) => {
            if (!cancelled) setSrc(url || fallback);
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

export function ProductionImage(props: {
    storageKey?: string;
    url?: string;
    alt?: string;
    className?: string;
    width?: number | string;
    height?: number | string;
    preview?: boolean;
}) {
    const src = useResolvedProductionImage(props.storageKey, props.url || "");
    if (!src) return null;
    return (
        <Image
            src={src}
            alt={props.alt || ""}
            width={props.width}
            height={props.height}
            className={cn("object-contain", props.className)}
            preview={props.preview ?? true}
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
