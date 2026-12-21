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
    const detail = (prefix: string) => raw.slice(prefix.length).replace(/^:\s*/, "").trim();
    if (raw.startsWith("unknown_action")) {
        return locale?.startsWith("zh")
            ? "模型用了一个不存在的创作动作，已拦截。请让它从动作清单里选，或直接说明要做的事。"
            : "The model used a creative action that does not exist. Ask it to pick from the action list, or say what you want done.";
    }
    if (raw.startsWith("foundation_incomplete")) {
        const rest = detail("foundation_incomplete");
        return locale?.startsWith("zh")
            ? `架构模型返回的地基内容不完整，多为空输出（${rest}）。本次没有写入地基，建议重试或给架构工种换一个模型。`
            : `The architect model returned an incomplete foundation, usually empty output (${rest}). Nothing was written; retry or switch the architect role to another model.`;
    }
    if (raw.startsWith("invalid_json")) {
        return locale?.startsWith("zh")
            ? "模型输出不是合法 JSON，原始内容已保留在 .minimalist/harness/failed/。多为输出被截断或模型退化，建议重试或换模型。"
            : "The model output was not valid JSON; raw output is kept under .minimalist/harness/failed/. Usually truncation or a degraded model; retry or switch models.";
    }
    if (raw.startsWith("held_not_found")) {
        return locale?.startsWith("zh")
            ? "没有找到扣留的章节。扣留稿位于 .minimalist/runtime/chapter-NN.hold.md。"
            : "No held chapter found. Held drafts live at .minimalist/runtime/chapter-NN.hold.md.";
    }
    if (raw.startsWith("held_revalidation_blocked")) {
        return locale?.startsWith("zh")
            ? "扣留稿复核仍未通过，章节继续扣留，正文未提交。具体原因见 .minimalist/reviews/ 下对应的 .hold.md。"
            : "The held chapter still fails validation and stays held; nothing was committed. See the matching .hold.md under .minimalist/reviews/.";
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
