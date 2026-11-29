# Tasks

## 1. Ledger ensure / migrate

- [ ] 1.1 Add ensure helpers that create missing novel continuity paths (`volumes/`, `characters/_template.md`, `current-state.md`, hooks, summaries, `novel-continuity` Skill) without overwriting existing files, and verify with a unit/regression covering “missing volume only”
- [ ] 1.2 Call ensure when opening/hydrating a novel workspace on desktop (`fs-store` / project open path) and verify an older workspace gains missing templates after open

## 2. Agent pipeline contract

- [ ] 2.1 Inject Editor novel system guidance (or Skill auto-attach) for plan → draft → review → settle, referencing `.minimalist` paths, and verify prompt/skill wiring via source-contract test
- [ ] 2.2 Ensure builtin Agent can read/write workspace text files for ledger + `chapters/` during novel Editor sessions, and verify a harness/unit path covers read-then-write for a fake chapter target
- [ ] 2.3 Document chapter target naming (`chapter-NN.md`) in AGENTS.md / Skill if still ambiguous, and verify zh scaffold strings mention settle-after-write

## 3. Concurrent tabs safety

- [ ] 3.1 Persist per-thread “active chapter path” (or equivalent) so concurrent tabs do not share a silent global chapter target, and verify switching tabs restores the thread’s chapter target
- [ ] 3.2 Add a regression or unit asserting two thread ids can target different `chapters/chapter-NN.md` paths without sharing one global pointer

## 4. Product copy & gates

- [ ] 4.1 Add zh-CN / en-US strings for any user-visible pipeline empty hints or errors, and verify locale key parity
- [ ] 4.2 Run `bun run typecheck` and the canvas/project regression suite; fix failures related to this change
- [ ] 4.3 Update CHANGELOG Unreleased (and VERSION only if releasing) describing novel continuity pipeline behavior

## Workflow follow-up

- Archive the change after review (`openspec archive` / opsx archive) once implementation is complete.
- Optional later: Editor ledger status strip (open hooks / current volume) — deferred per design open questions.
