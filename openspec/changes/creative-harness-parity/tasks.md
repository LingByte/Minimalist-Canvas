# Tasks

## 1. Harness core

- [x] 1.1 Add `creative-harness` module: contracts (ActionResult, profiles, capability ids), registry, episode JSONL log, async work lock, `commitAtomicFileSet`
- [x] 1.2 Register all capability action ids (longform/short/script/storyboard/interactive-film/interactive-world/adaptation/translation/visual/workspace) with profile bindings
- [x] 1.3 Unit-test registry reject-unknown + atomic commit rollback behavior

## 2. Longform novel (full loop)

- [x] 2.1 Implement ledger ensure/migrate (fold novel-agent-pipeline 1.x) without overwrite
- [x] 2.2 Implement `create_book` / foundation readiness checks against `.minimalist` + `chapters/`
- [x] 2.3 Implement `write_chapters`: plan → context → draft → settle → audit observations → validate → atomic persist
- [x] 2.4 Implement `review_chapter`, `revise_chapter` (spot-fix/polish/rewrite/rework/anti-detect), `resync_chapter_state`
- [x] 2.5 Source-contract / unit tests for settle-after-write and review-does-not-rewrite

## 3. Agent + Editor wiring

- [x] 3.1 Add workspace read/write/list tools for Editor sessions via `project-workspace-fs`
- [x] 3.2 Add `creative_execute` (or per-action tools) calling harness; inject novel system contract in Editor
- [x] 3.3 Per-thread workId/chapterPath metadata for concurrent tabs
- [x] 3.4 Auto-attach profile skills from project `.minimalist/skills` + bundled creative skills

## 4. Remaining production pipelines

- [x] 4.1 Short fiction runner (`short_fiction_run` + revise package)
- [x] 4.2 Script + storyboard runners
- [x] 4.3 Adaptation runners (fanfic/spinoff/imitation/continuation) with lineage
- [x] 4.4 Translation runner with glossary + resume
- [x] 4.5 Visual cover runner via existing image channels
- [x] 4.6 Interactive film graph actions
- [x] 4.7 Interactive world play_start / play_step

## 5. Skills, copy, gates

- [x] 5.1 Author Canvas original SKILL.md packs for each profile (longform, review, deslop, short, script, storyboard, play, film, translation, cover, adaptation, continuity)
- [x] 5.2 zh-CN / en-US strings for production actions and errors
- [x] 5.3 `bun run typecheck` + relevant regressions; CHANGELOG Unreleased
- [x] 5.4 Mark `novel-agent-pipeline` superseded / archive after ledger tasks verified here

## Workflow follow-up

- Archive `creative-harness-parity` after verify; sync specs to `openspec/specs/`.
