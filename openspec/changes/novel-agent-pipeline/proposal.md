# Proposal

> **Superseded by `creative-harness-parity`.** Ledger + novel pipeline goals are folded into the full Creative Harness program. Prefer implementing / archiving that change.

## Why

Long-form novel writing cannot rely on chat memory alone: characters, volume outlines, and world state drift across chapters. Competitors like InkOS and AI-Novel-Writing-Assistant treat disk files as the source of truth and run skill/agent pipelines around them. Minimalist Canvas already scaffolds `.minimalist` truth files and a `novel-continuity` Skill; we now need a productized pipeline so Editor-mode Agent can plan → write → review → settle state against those files.

## What Changes

- Formalize the **novel continuity ledger** (volumes / characters / current-state / hooks / summaries) as a product capability, not just scaffold templates
- Add an Editor-mode **novel agent pipeline** that forces read-before-write and settle-after-write against `.minimalist` + `chapters/`
- Wire builtin Agent tools/skills so multi-tab sessions can run chapter work without losing ledger updates
- Optionally surface ledger status in the Editor UI (which volume/chapter is active, open hooks count) — non-blocking for v1
- **No BREAKING** API changes; existing video projects and canvas mode stay untouched

## Capabilities

### New Capabilities

- `novel-continuity-ledger`: Disk-backed truth model for novel projects (volumes, characters, state, hooks, summaries) and migration/ensure rules for older workspaces
- `novel-agent-pipeline`: Editor Agent workflow that plans, drafts, reviews, and settles chapters using Skills (`novel-continuity`, `humanizer-chinese`, `aigc-check`) with explicit file I/O contracts

### Modified Capabilities

- (none — no existing OpenSpec capability yet covers novel project truth files)

## Impact

- Code: `project-scaffold.ts`, `fs-store` ensure/migrate, builtin Agent harness / skills loading, Editor shell (optional status chrome)
- Data: novel workspaces under `storageRoot/workspaces/{id}/.minimalist/` and `chapters/`
- Platform: desktop (Tauri) primary; web preview remains read-limited for FS
- Docs/i18n: zh-CN + en-US for any new Editor/Agent copy
- CHANGELOG / VERSION: required when shipping user-visible pipeline behavior
- Out of scope: full InkOS Play/interactive worlds, auto-director overnight loops, RAG vector DB (v1 uses FTS/file reads only), video project pipeline
