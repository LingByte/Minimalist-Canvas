# Design

## Context

InkOS 2.0 (reference under `example/inkos-master`, AGPL) runs a Pi-agent Creative Harness: discussion stays discussion; mutation only via typed capability actions; Skills supply methods without write rights; longform uses Planner→Composer→Writer(settle)→Auditor→Validator→atomic persist. Canvas already has Editor FS (`project-workspace-fs`), builtin Agent ReAct loop, `.minimalist` novel scaffolds, and a thinner `novel-agent-pipeline` plan. Goal: **full capability parity** via clean-room TypeScript inside `@canvas`, not a fork.

## Goals / Non-Goals

**Goals:**
- One harness shared by Chat tools and explicit production buttons
- Every InkOS production capability listed in proposal, with real runners that persist artifacts (not stub “coming soon” shells)
- Longform first vertical slice complete (foundation + write_chapters settle loop + review + revise)
- Other capabilities land as working MVP runners in the same change program (may ship in sequenced PRs/tasks but same OpenSpec change)
- Disk truth + ActionResult proof; review ≠ auto-rewrite

**Non-Goals:**
- Copying InkOS source, prompts, or Studio React trees
- Replacing Canvas mode / video workbench
- Pixel-clone InkOS Studio chrome
- Vector RAG (v1: file reads + optional later FTS)

## Decisions

1. **Clean-room contracts, Canvas stack**  
   Reimplement harness contracts in `src/features/canvas/lib/creative-harness/`. Use existing builtin Agent + OpenAI-compatible chat; do not adopt `@mariozechner/pi-agent` unless later justified.  
   *Alt:* vendor InkOS packages — rejected (AGPL).

2. **Capability IDs mirror InkOS surface**  
   `longform`, `short-fiction`, `script`, `storyboard`, `interactive-film`, `interactive-world`, `adaptation`, `translation`, `visual`, `workspace`. Action names align for mental model (`write_chapters`, `create_book`, …) but implementations are ours.

3. **Works under project workspace**  
   Prefer `works/<workId>/` with `work.json` + `source/` for multi-work projects; novel `kind` projects may use root `.minimalist` + `chapters/` as the default longform work’s source projection for backward compatibility.  
   *Alt:* only `.minimalist` forever — rejected; blocks short/play/script coexistence.

4. **Markdown-first truth for v1; JSON optional**  
   Authoritative human files: `current-state.md`, `hooks.md`, summaries, volumes, characters. Optional `story/state/*.json` can follow once settlers stabilize.  
   *Alt:* dual JSON reducer from day one — deferred complexity.

5. **Atomic commit helper**  
   `commitAtomicFileSet`: write all temps then rename/replace; on failure leave previous revision. Episode log under `.minimalist/harness/episodes.jsonl` (or sqlite later).

6. **Skills = method injection**  
   Bundle InkOS-equivalent skill *roles* as original Canvas SKILL.md texts (rewrite, don’t paste AGPL skill bodies wholesale). Auto-attach by profile; `@skill` / `use_skill` still works.

7. **Supersede `novel-agent-pipeline`**  
   Fold its ensure/ledger/agent tasks into this change’s task list; archive or abandon the old change once parity tasks cover them.

8. **Phased delivery inside one change**  
   Tasks ordered: harness core → longform complete → workspace FS tools → short/script/storyboard → adaptation/translation/cover → interactive-film → interactive-world → polish/i18n/tests. Each phase must leave previous capabilities green.

## Risks / Trade-offs

- [Scope explosion] → Mitigation: task gates; longform must pass regressions before Play UI polish  
- [AGPL contamination] → Mitigation: no copy-paste from `example/inkos-master`; agents read for behavior only; original prompts  
- [Agent ignores settle] → Mitigation: high-level `creative_execute` tool runs full pipeline in-process, not “please remember to settle” prose  
- [Concurrent tabs] → Mitigation: per-thread workId/chapterPath; book-level async mutex in harness  
- [Web preview FS] → Mitigation: tools return clear desktop-only errors  

## Migration Plan

1. Ensure novel ledger on open (from novel-agent-pipeline)  
2. Add harness module + longform actions  
3. Register agent tools; Editor production affordances  
4. Add remaining capability runners + skills  
5. Migrate existing novel workspaces into default work projection without overwriting user files  
6. CHANGELOG; archive both OpenSpec changes when done  

Rollback: feature-flag harness tools; ledger files remain inert templates.

## Open Questions

- Whether Play and interactive-film need dedicated Editor panes in v1 or file+chat only first  
- Whether episode store is JSONL or SQLite for 1.0  
