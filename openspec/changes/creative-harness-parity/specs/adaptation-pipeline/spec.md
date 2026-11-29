## ADDED Requirements

### Requirement: Derivative works record lineage
fanfic_create, spinoff_create, imitation_create, and continuation_import MUST persist a new work with explicit lineage to the source canon (path or work id) and MUST NOT overwrite the source manuscript.

#### Scenario: Fanfic init keeps source intact
- **WHEN** fanfic_create runs from a source file
- **THEN** a new work directory is created with lineage metadata
- **AND** the source file content is unchanged
