## ADDED Requirements

### Requirement: Continuity ledger is disk truth
Novel longform works MUST maintain a continuity ledger on disk: volumes, characters, current-state, hooks, chapter summaries, and chapters. Opening or ensuring a novel workspace MUST create missing ledger templates without overwriting existing user files.

#### Scenario: Missing hooks template is filled on ensure
- **WHEN** a novel workspace is missing `.minimalist/hooks.md` but has other ledger files
- **THEN** ensure creates only the missing hooks template
- **AND** existing current-state.md content is unchanged

### Requirement: write_chapters runs the full production loop
Invoking write_chapters MUST plan the chapter, assemble governed context (protected intent/rules/state), draft prose, settle continuity files, record review observations without auto-rewriting, validate consistency, and atomically persist chapter + ledger updates.

#### Scenario: Successful next chapter updates ledger
- **WHEN** write_chapters completes for the next chapter number
- **THEN** a new chapter file exists under chapters/
- **AND** current-state, hooks, and chapter-summaries reflect the new chapter
- **AND** ActionResult lists those paths

#### Scenario: Review does not rewrite prose
- **WHEN** continuity audit finds issues during write_chapters
- **THEN** observations are stored with the chapter metadata or review file
- **AND** chapter prose is not automatically rewritten by the auditor

### Requirement: Explicit review and revise
review_chapter MUST re-audit a persisted chapter and persist observations. revise_chapter MUST support modes including spot-fix, polish, rewrite, rework, and anti-detect, preserve prior revision lineage where feasible, and re-settle state when prose changes materially.

#### Scenario: Revise polish preserves plot facts
- **WHEN** revise_chapter runs in polish mode
- **THEN** wording may change
- **AND** established events and continuity ledger facts are not contradicted without an explicit settle update

### Requirement: create_book builds foundation
create_book (or equivalent foundation action) MUST generate outline/volume intent, writing rules, initial characters, current-state, hooks, and chapter index readiness before write_chapters is allowed on an empty book.

#### Scenario: Write blocked until foundation ready
- **WHEN** foundation files required by readiness checks are missing
- **THEN** write_chapters fails with a clear readiness error
- **AND** no partial chapter file is committed
