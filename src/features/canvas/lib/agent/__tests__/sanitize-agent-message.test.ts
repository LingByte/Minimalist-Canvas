import { describe, expect, it } from "vitest";

import { sanitizeAssistantChatText, stripAssistantNodeIds } from "@canvas/lib/agent/sanitize-agent-message";

describe("stripAssistantNodeIds", () => {
    it("removes parenthetical canvas ids from prompt summaries", () => {
        const input = [
            "3 个节点提示词已成功写入：",
            "",
            "- **场景 1** (`image-ar9MqgeOdpFS8WNVh0-ga`) : 清晨森林边缘，薄雾，广角",
            "- **场景 2** (`image-ZmHuzV6wjmAd-WPFnVRSP`) : 午后小镇街道，咖啡馆，中景",
            "- **场景 3** (`image-GKvS-E7RbQ5UGaZyG1emb`) : 黄昏海边悬崖，剪影，远景",
            "",
            "需要生成图片吗？",
        ].join("\n");
        expect(stripAssistantNodeIds(input)).toBe(
            [
                "3 个节点提示词已成功写入：",
                "",
                "- **场景 1**：清晨森林边缘，薄雾，广角",
                "- **场景 2**：午后小镇街道，咖啡馆，中景",
                "- **场景 3**：黄昏海边悬崖，剪影，远景",
                "",
                "需要生成图片吗？",
            ].join("\n"),
        );
    });

    it("keeps ordinary words that only look similar to node ids", () => {
        expect(stripAssistantNodeIds("先走 image-to-video，再补一张图。")).toBe("先走 image-to-video，再补一张图。");
    });
});

describe("sanitizeAssistantChatText", () => {
    it("drops persisted path dumps before sanitizing ids", () => {
        expect(sanitizeAssistantChatText("已落盘：chapters/001.md\n\n已更新 **场景 1** (`image-ar9MqgeOdpFS8WNVh0-ga`)。")).toBe(
            "已更新 **场景 1**。",
        );
    });
});
