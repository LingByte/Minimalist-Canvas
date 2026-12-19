import type { ReactNode } from "react";

import { cn } from "@canvas/lib/utils";

type EmptyStateProps = {
    description?: ReactNode;
    action?: ReactNode;
    children?: ReactNode;
    compact?: boolean;
    className?: string;
    image?: boolean;
};

export function EmptyState({ description, action, children, compact = false, className, image = true }: EmptyStateProps) {
    return (
        <div
            className={cn(
                "flex flex-col items-center justify-center text-center",
                compact ? "gap-2 px-3 py-5" : "gap-3 px-4 py-8",
                className,
            )}
        >
            {image ? (
                <img
                    src="/empty-state.png"
                    alt=""
                    className={cn("object-contain", compact ? "h-16 w-16" : "h-36 w-36")}
                    draggable={false}
                />
            ) : null}
            {description ? <div className="max-w-md text-sm leading-6 text-stone-500 dark:text-stone-400">{description}</div> : null}
            {action || children ? <div className="flex flex-wrap items-center justify-center gap-2">{action || children}</div> : null}
        </div>
    );
}
