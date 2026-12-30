import { Cpu } from "lucide-react";

import { resolveModelIcon } from "@canvas/lib/model-icon";
import { cn } from "@canvas/lib/utils";
import { modelOptionName } from "@canvas/stores/use-config-store";
import { SmartImage } from "@/components/smart-image";

export function ModelIcon({ model, className = "size-4" }: { model: string; className?: string }) {
    const icon = resolveModelIcon(modelOptionName(model));
    const fallback = <Cpu className={cn(className, "shrink-0 opacity-70")} />;
    if (!icon) return fallback;
    return <SmartImage key={icon.src} src={icon.src} alt="" loading="eager" draggable={false} className={cn(className, "shrink-0 object-contain", icon.mono && "dark:invert")} fallback={fallback} />;
}
