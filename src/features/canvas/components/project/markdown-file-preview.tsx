import { useMemo } from "react";
import { Streamdown } from "streamdown";
import { createMermaidPlugin } from "@streamdown/mermaid";
import { useTranslation } from "react-i18next";

import { useThemeStore } from "@canvas/stores/use-theme-store";

import "@canvas/styles/markdown-file-preview.css";

type MarkdownFilePreviewProps = {
    value: string;
};

/**
 * Full markdown preview for the editor center pane:
 * GFM via Streamdown + Mermaid diagrams via @streamdown/mermaid.
 */
export function MarkdownFilePreview({ value }: MarkdownFilePreviewProps) {
    const { t } = useTranslation();
    const colorTheme = useThemeStore((state) => state.theme);
    const isDark = colorTheme === "dark";

    const plugins = useMemo(
        () => ({
            mermaid: createMermaidPlugin({
                config: {
                    startOnLoad: false,
                    securityLevel: "strict",
                    theme: isDark ? "dark" : "default",
                    fontFamily:
                        'ui-sans-serif, system-ui, -apple-system, "Segoe UI", "PingFang SC", "Noto Sans SC", sans-serif',
                },
            }),
        }),
        [isDark],
    );

    return (
        <div className="mc-md-preview h-full overflow-auto px-6 py-5">
            <Streamdown
                key={isDark ? "dark" : "light"}
                className="agent-streamdown mc-md-streamdown prose prose-sm dark:prose-invert max-w-none"
                plugins={plugins}
                parseIncompleteMarkdown={false}
                codeBlockMaxHeight={Infinity}
                tableMaxHeight={Infinity}
                controls={{
                    code: { copy: true, download: false },
                    table: { copy: true, download: false, fullscreen: false },
                    mermaid: { download: true, copy: true, fullscreen: true, panZoom: true },
                }}
                mermaid={{
                    errorComponent: ({ error, retry }) => (
                        <div className="mc-md-mermaid-error" role="alert">
                            <div className="mc-md-mermaid-error-title">{t("canvas.editor.mermaidFailed")}</div>
                            <div className="mc-md-mermaid-error-detail">{error}</div>
                            <button type="button" className="mc-md-mermaid-retry" onClick={retry}>
                                {t("canvas.editor.treeRetry")}
                            </button>
                        </div>
                    ),
                }}
            >
                {value}
            </Streamdown>
        </div>
    );
}
