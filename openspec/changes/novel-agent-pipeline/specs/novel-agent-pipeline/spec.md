# Spec Delta

## Purpose

Defines how Editor-mode Agent runs a novel chapter pipeline that reads and writes the continuity ledger instead of relying on conversation memory alone.

## ADDED Requirements

### Requirement: Pipeline stages for chapter work
In Editor mode for a novel project, the Agent MUST support a chapter pipeline with stages: plan (volume + state), draft (`chapters/`), review (rules + hooks), and settle (summaries + state + hooks).

#### Scenario: User asks to write the next chapter
- **WHEN** the user requests writing or continuing a chapter in Editor mode
- **THEN** the Agent follows plan → draft → review → settle against `.minimalist` and `chapters/` rather than only updating chat text

### Requirement: Read before draft
Before drafting chapter prose, the Agent MUST read the relevant volume file, `current-state.md`, recent `chapter-summaries.md` entries, and character cards for characters appearing in the chapter.

#### Scenario: Draft blocked without ledger context
- **WHEN** required ledger files are missing or unreadable
- **THEN** the Agent reports which paths failed and does not claim the chapter was completed

### Requirement: Settle after draft
After a successful chapter draft or revision, the Agent MUST update `chapter-summaries.md` and `current-state.md`, and MUST update `hooks.md` when foreshadowing status changed.

#### Scenario: Settlement completes the turn
- **WHEN** chapter prose has been written to `chapters/`
- **THEN** the same work turn updates the summary and current-state ledger files before the Agent marks the task done

### Requirement: Skills are selectable for pipeline stages
The pipeline MUST be able to invoke project Skills `novel-continuity`, `humanizer-chinese`, and `aigc-check` for continuity, style, and detection stages respectively.

#### Scenario: Humanizer after draft
- **WHEN** the user requests de-AI polish on a drafted chapter
- **THEN** the Agent applies `humanizer-chinese` against the chapter file without discarding ledger settlement rules

### Requirement: Multi-tab sessions keep ledger writes scoped
Concurrent Agent conversation tabs MUST NOT interleave ledger writes for different chapter targets without identifying the target paths in tool/file operations.

#### Scenario: Two tabs drafting different chapters
- **WHEN** tab A drafts chapter 4 and tab B drafts chapter 5
- **THEN** each tab writes its own `chapters/chapter-NN.md` and settlement updates remain attributable to that chapter number
