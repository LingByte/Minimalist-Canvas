---
name: novel-continuity
description: |
  以 `.minimalist` 真源文件维护长篇连续性：卷纲、角色卡、当前状态、伏笔池、章节摘要。
  写章前读取、写章后回写；禁止只把设定留在对话记忆里。
  Use when asked to 写章、续写、更新大纲、维护人设、结算状态、回收伏笔、novel continuity.
---

# 小说连续性（真源文件优先）

> **原则：磁盘上的 Markdown / JSON 是唯一真相；对话只是控制面。**

本 Skill 约束 Agent 在小说项目中如何读写 `.minimalist`，对齐 InkOS「状态落盘」与 AI-Novel-Writing-Assistant「世界/角色库」思路。

## 真源地图（必读）

| 路径 | 职责 | 何时读 | 何时写 |
| --- | --- | --- | --- |
| `.minimalist/project.json` | 书名、题材、目标字数、状态 | 开书 / 改元数据 | 元数据变更时 |
| `.minimalist/volumes/` | **卷纲**：一卷一文件 | 规划章、写章前 | 调卷结构、章意图时 |
| `.minimalist/outline.md` | 全书总览索引（指向各卷） | 开书总览 | 增删卷时 |
| `.minimalist/characters/*.md` | **角色卡**（一人一文件） | 写章前相关角色 | 人设/关系变化后 |
| `.minimalist/current-state.md` | **世界状态事实** | 每章写前 | 每章写后结算 |
| `.minimalist/hooks.md` | 伏笔池 | 写章前 / 审校 | 埋设或回收后 |
| `.minimalist/chapter-summaries.md` | 近章摘要滚动窗 | 写章前 | 每章完成后追加 |
| `.minimalist/writing-rules.md` | 禁词与节奏规则 | 写章前 / 审校 | 用户明确改规则时 |
| `.minimalist/world-view.md` | 世界观 | 涉设定时 | 设定变更时 |
| `chapters/chapter-NN.md` | 正文 | 续写 / 审校 | 撰写与修订时 |

## 写章管线（强制顺序）

1. **定位**：确认目标 `chapter-NN` 与所属卷（读 `volumes/volume-XX.md`）
2. **取境**：读 `current-state.md` + 近 3 条 `chapter-summaries.md` + 本章出场角色卡
3. **取钩**：扫 `hooks.md` 中 `open` / `progressing` 且与本章相关的行
4. **撰写**：正文只写入 `chapters/`，不要把整章塞进聊天
5. **结算**（同一轮必须完成，不可只口头说「已更新」）：
   - 追加本章摘要到 `chapter-summaries.md`
   - 更新 `current-state.md` 中变化字段（位置、关系、物资、时间线…）
   - 更新 `hooks.md` 状态（`open` → `progressing` / `resolved`）
   - 若人设有实质变化，回写对应 `characters/*.md`

## 卷纲文件约定

`volumes/volume-01.md` 推荐结构：

```markdown
# 第1卷 · 卷名

## 卷目标
（本卷要解决的核心冲突）

## 章表
| 章号 | 标题 | 意图 | 出场 | 状态 |
| --- | --- | --- | --- | --- |
| 1 | … | … | … | drafted |

## 细纲
### 第1章
- 事件：
- 节拍：
- 章末钩子：
```

## 角色卡约定

`characters/{name}.md` 至少包含：设定、声口、弧光、关系、禁忌、当前状态快照（可与 `current-state.md` 交叉引用）。

## 禁止事项

- 禁止「只在对话里记住」人物关系 / 物资 / 伏笔，而不改真源文件
- 禁止覆盖用户已手改的真源段落时不说明 diff
- 禁止跳过写章后的状态结算

## 与其它 Skills

- 去 AI 味：`humanizer-chinese`
- AIGC 检测：`aigc-check`
- 本 Skill 负责**连续性账本**；文风与检测交给上述 Skills
