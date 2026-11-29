import { useEffect, useState } from "react";
import { BookMarked } from "lucide-react";

import { cn } from "@canvas/lib/utils";

function titleGlyph(title?: string) {
    const t = (title || "").trim();
    if (!t) return "书";
    return t.slice(0, 1);
}

/**
 * Novel cover with a soft book-style placeholder — never the browser/Tauri broken-image icon.
 */
export function NovelCover({
    src,
    title,
    className,
    imgClassName,
}: {
    src?: string | null;
    title?: string;
    className?: string;
    imgClassName?: string;
}) {
    const [failed, setFailed] = useState(false);
    const clean = (src || "").trim();
    const showImage = Boolean(clean) && !failed;

    useEffect(() => {
        setFailed(false);
    }, [clean]);

    return (
        <div
            className={cn(
                "relative grid shrink-0 place-items-center overflow-hidden rounded-xl",
                className,
            )}
            aria-hidden={showImage ? undefined : true}
        >
            {showImage ? (
                <img
                    src={clean}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className={cn("size-full object-cover", imgClassName)}
                    onError={() => setFailed(true)}
                />
            ) : (
                <div
                    className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 px-1.5 text-center"
                    style={{
                        background:
                            "linear-gradient(160deg, rgba(120,113,108,0.22) 0%, rgba(68,64,60,0.55) 48%, rgba(41,37,36,0.85) 100%)",
                    }}
                >
                    <span
                        className="grid size-8 place-items-center rounded-lg border border-white/15 bg-white/10 text-sm font-semibold tracking-wide text-stone-100 shadow-sm backdrop-blur-[2px]"
                        style={{ fontFamily: '"Songti SC","Noto Serif SC","Georgia",serif' }}
                    >
                        {titleGlyph(title)}
                    </span>
                    <BookMarked className="size-3.5 text-stone-300/80" strokeWidth={1.75} />
                </div>
            )}
        </div>
    );
}
