# Spec Delta

## Purpose

Defines the disk-backed novel continuity ledger under `.minimalist` so volume outlines, characters, and world state remain authoritative across Agent sessions.

## ADDED Requirements

### Requirement: Novel workspace exposes continuity truth files
A novel-kind project workspace MUST include continuity ledger paths under `.minimalist`: `volumes/` (at least `volume-01.md`), `characters/` (with template), `current-state.md`, `hooks.md`, `chapter-summaries.md`, `outline.md`, and `skills/novel-continuity/SKILL.md`.

#### Scenario: New novel project scaffold
- **WHEN** the user creates a novel-kind project on desktop
- **THEN** the workspace contains the continuity ledger files and directories listed above

#### Scenario: Video project stays separate
- **WHEN** the user creates a video-kind project
- **THEN** the workspace MUST NOT require novel `volumes/` continuity ledger files

### Requirement: Ensure upgrades older novel workspaces
Opening or ensuring a novel workspace MUST create any missing continuity ledger files without overwriting user-edited content for files that already exist.

#### Scenario: Missing volume file on ensure
- **WHEN** an existing novel workspace lacks `.minimalist/volumes/volume-01.md`
- **THEN** ensure creates that template file and leaves other existing `.minimalist` files unchanged

### Requirement: Continuity Skill is project-local
Novel projects MUST ship `.minimalist/skills/novel-continuity/SKILL.md` describing mandatory read-before-write and settle-after-write rules for the ledger.

#### Scenario: Skill present after scaffold
- **WHEN** a novel project is scaffolded
- **THEN** `.minimalist/skills/novel-continuity/SKILL.md` exists and references volumes, characters, and current-state

### Requirement: Chapter body lives outside the ledger
Chapter prose MUST be stored under `chapters/` (for example `chapter-NN.md`), not embedded as the sole copy inside chat history.

#### Scenario: Chapter file convention
- **WHEN** the Agent drafts chapter 3
- **THEN** the durable chapter body is written to `chapters/chapter-03.md` (or equivalent NN naming) while ledger files only receive summaries and state deltas
