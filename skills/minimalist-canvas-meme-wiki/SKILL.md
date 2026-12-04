---
name: minimalist-canvas-meme-wiki
description: >-
  Offline Chinese meme / 热梗 wiki (~6800 entries). Use when the user asks to 查梗、
  这是什么梗、组梗包、玩梗、抽象短剧素材, or needs slang meaning before writing.
  Prefer the bundled script over guessing.
disable-model-invocation: false
---

# Minimalist Canvas 热梗百科

本地离线梗库。词条 JSON 在本 skill 的 `assets/`，用脚本查询，**不要硬猜梗义**。

```bash
node "{baseDir}/scripts/meme-wiki.mjs" <command> ...
```

Requires Node ≥ 18. No network. No npm deps.

## Layout

```
minimalist-canvas-meme-wiki/
├── SKILL.md
├── assets/
│   └── meme-wiki.json      # ~6800 entries (source of truth)
└── scripts/
    └── meme-wiki.mjs       # lookup / search / pack
```

## Commands

```bash
# 查单个梗（名 / 别名 / 缩写）
node "{baseDir}/scripts/meme-wiki.mjs" lookup "绝绝子"

# 关键词多条命中
node "{baseDir}/scripts/meme-wiki.mjs" search "抽象" --limit 6

# 按题材组梗包（校园 / 职场 / 抽象 / 短视频…）
node "{baseDir}/scripts/meme-wiki.mjs" pack "校园" --limit 8
node "{baseDir}/scripts/meme-wiki.mjs" pack "职场" --tags "上班,领导"

# 词库规模
node "{baseDir}/scripts/meme-wiki.mjs" stats

# 机器可读
node "{baseDir}/scripts/meme-wiki.mjs" search "社死" --json
```

Override data path with `--data /path/to.json` or `MEME_WIKI_JSON`.

## Agent rules

1. 拿不准的梗 / 黑话：先跑 `lookup` 或 `search`，查不到就说不知道，不要编出处。
2. 写梗短剧 / 玩抽象：先 `pack`（或 `search`）拿 4–8 张卡，只挑 **2–4 个主梗**；每段/每镜最多绑一个主梗。
3. 把「怎么接梗」写进对白或动作，**不要**把百科原文整段贴进正文/分镜。
4. 只有用户明确问「这是什么梗」时才解释出处，一两句即可。
5. 本 skill 是独立热梗工具；不依赖画布内置 `search_meme_wiki` tool（已下线）。
