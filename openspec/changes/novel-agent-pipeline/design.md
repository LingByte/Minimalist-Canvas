# Design

## Context

See proposal.md — Why. Current desktop novel workspaces already scaffold `.minimalist` truth files (`volumes/`, `characters/`, `current-state.md`, hooks, summaries) and ship `novel-continuity` / `humanizer-chinese` / `aigc-check` Skills. Editor mode has a file tree + multi-tab Agent sessions. Missing piece: a productized pipeline that *enforces* ledger I/O (inspired by InkOS harness + AI-Novel-Writing-Assistant director/world bank), plus ensure/migrate for older workspaces.

Constraints: Tauri FS for desktop; web preview has limited FS; Bun/Rsbuild; keep video/canvas modes unchanged; zh-CN/en-US parity.

## Goals / Non-Goals

**Goals:**
- Treat ledger files as the source of truth for continuity
- Give builtin Agent a clear chapter pipeline contract (plan/draft/review/settle)
- Ensure older novel workspaces gain missing ledger files safely
- Keep concurrent Agent tabs from silently clobbering each other’s chapter targets

**Non-Goals:**
- Full InkOS Play / interactive game worlds
- Overnight auto-director loops (AI-Novel V2 style) in v1
- Vector RAG / SQLite FTS beyond simple file reads (defer)
- Replacing CodeMirror/Monaco or rewriting the whole Editor shell

## Decisions

1. **File-first ledger, Skill-enforced pipeline**  
   Prefer strengthening `novel-continuity` + Agent system prompts / tool guidance over a separate Rust service.  
   *Alt considered:* dedicated continuity daemon — rejected for v1 complexity.

2. **InkOS-like settle step, AI-Novel-like world/character bank**  
   Volumes + character cards + current-state mirror those products’ “truth files / 世界库” without copying AGPL code.  
   *Alt considered:* single `bible.md` blob — rejected; harder for Agents to patch surgically.

3. **Ensure on open, never overwrite**  
   `ensureMinimalistProjectWorkspace` / a dedicated ensure path fills missing templates only.  
   *Alt considered:* force-resync from app templates — rejected; destroys user edits.

4. **Pipeline as guided Agent turns, not a hard state machine UI**  
   v1 uses Skill + prompts + optional checklist messages; a visual stage rail can come later.  
   *Alt considered:* modal wizard — slower and fights multi-tab chat UX.

5. **Chapter targeting via explicit paths**  
   Each turn names `chapters/chapter-NN.md` and matching volume; tabs store last target in thread metadata if needed.  
   *Alt considered:* global “active chapter” singleton — races under concurrent tabs.

## Risks / Trade-offs

- [Agents ignore Skills] → Mitigation: inject continuity checklist into Editor novel system prompt; regression asserts scaffold + skill presence  
- [Concurrent tabs race on `hooks.md`] → Mitigation: require chapter-scoped deltas; later file locks / merge helpers  
- [Older projects missing dirs] → Mitigation: ensure-on-open creates templates only  
- [AGPL reference products] → Mitigation: learn architecture patterns only; no code copy from InkOS / AI-Novel-Writing-Assistant

## Migration Plan

1. Ship scaffold + skill (already partially landed)  
2. Add ensure/migrate for missing ledger paths on novel workspace open  
3. Wire Editor Agent system prompt + skill selection for novel kind  
4. Add source-contract regressions for ledger paths and pipeline Skill references  
5. Optional CHANGELOG / VERSION when user-visible pipeline copy ships  

Rollback: feature-flag prompt injection; ledger files remain harmless templates if unused.

## Open Questions

- Whether v1 shows a compact “ledger status” strip in Editor (volume / open hooks) or stays chat-only  
- Whether chapter NN padding is zero-padded (`01`) everywhere (scaffold currently uses narrative `NN`)
