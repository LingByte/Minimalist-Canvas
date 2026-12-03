import { Streamdown } from "streamdown";

import { cn } from "@canvas/lib/utils";

import "@canvas/styles/markdown-file-preview.css";

type ScriptMarkdownProps = {
    value: string;
    className?: string;
    /** Allow half-finished tokens while streaming. */
    streaming?: boolean;
};

export function ScriptMarkdown({ value, className, streaming = false }: ScriptMarkdownProps) {
    return (
        <div className={cn("mc-md-preview overflow-auto", className)}>
            <Streamdown
                className="agent-streamdown mc-md-streamdown prose prose-sm dark:prose-invert max-w-none"
                parseIncompleteMarkdown={streaming}
                codeBlockMaxHeight={Infinity}
                tableMaxHeight={Infinity}
                controls={{
                    code: { copy: true, download: false },
                    table: { copy: true, download: false, fullscreen: false },
                    mermaid: { download: false, copy: false, fullscreen: false, panZoom: false },
                }}
            >
                {value || " "}
            </Streamdown>
        </div>
    );
}
