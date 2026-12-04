# 伏笔账本

- 状态机：`open` → `progressing` → `resolved`（可 `deferred`）。
- 新伏笔必须带可回收方向；无回报的空气钩子不要进池。
- 写章时优先触碰与本章相关的 open/progressing 钩子。
- 结算时用明确 id 操作；禁止只在正文里埋了却不登记。
