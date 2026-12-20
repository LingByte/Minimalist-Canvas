/** Map harness machine errors to short, user-facing copy. */

const KNOWN: Record<string, { zh: string; en: string }> = {
    action_cancelled: {
        zh: "操作已中断（可能点了停止，或会话被切换）。未写入或只写入了部分文件，可重试。",
        en: "Action interrupted (stop clicked or session switched). Little or nothing was written — retry when ready.",
    },
    schedule_model_not_ready: {
        zh: "文本模型或 API 未就绪，请先在配置里选好渠道与模型。",
        en: "Text model / API is not ready. Configure a channel and model first.",
    },
    action_cancelled_duplicate: {
        zh: "操作已中断。",
        en: "Action interrupted.",
    },
};

export function formatHarnessError(error: string | undefined | null, locale?: string): string {
    const raw = String(error || "").trim();
    if (!raw) return locale?.startsWith("zh") ? "执行失败" : "Action failed";

    if (raw.startsWith("confirmation_required:")) {
        const action = raw.slice("confirmation_required:".length) || "action";
        return locale?.startsWith("zh")
            ? `需要确认后再执行：${action}（请在创作菜单点对应按钮，或在参数里加 confirmed: true）`
            : `Confirmation required for ${action}. Run it from the production menu, or pass confirmed: true.`;
    }
    if (raw.startsWith("output_truncated")) {
        return locale?.startsWith("zh")
            ? "模型输出达到上限被截断，内容不完整。请换用输出上限更大的模型或渠道，或把任务拆小后重试。"
            : "Model output hit its token ceiling and was truncated. Use a model or channel with a larger output limit, or split the task, then retry.";
    }

    const known = KNOWN[raw];
    if (known) return locale?.startsWith("zh") ? known.zh : known.en;

    // AbortError / DOMException noise
    if (/^abort(ed|error)?$/i.test(raw) || /The operation was aborted/i.test(raw) || raw === "Aborted") {
        return KNOWN.action_cancelled[locale?.startsWith("zh") ? "zh" : "en"];
    }

    return raw;
}

export function isHarnessCancelError(error: string | undefined | null): boolean {
    const raw = String(error || "").trim();
    return (
        raw === "action_cancelled" ||
        /^abort/i.test(raw) ||
        /The operation was aborted/i.test(raw) ||
        raw === "Aborted"
    );
}
