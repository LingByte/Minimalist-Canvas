## ADDED Requirements

### Requirement: Short fiction run produces a complete package
short_fiction_run MUST persist a complete short manuscript, outline record, review notes, and sales/package copy under the work source tree, returning ActionResult with those paths.

#### Scenario: Short run completes
- **WHEN** the user runs short_fiction_run with title and brief
- **THEN** manuscript and outline files are persisted
- **AND** review notes are persisted as observations
- **AND** ActionResult ok=true lists the package paths
