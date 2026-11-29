## ADDED Requirements

### Requirement: Script create persists a screenplay artifact
script_create MUST generate a script-spec and script body under the work source, suitable for screenplay / short-drama / audio-drama profiles selected by input.

#### Scenario: Script create writes files
- **WHEN** script_create completes successfully
- **THEN** script-spec and script files exist on disk
- **AND** ActionResult includes their relative paths
