## ADDED Requirements

### Requirement: Play world start and step persist world state
play_start MUST create a world contract and initial world-state. play_step MUST advance time/entities according to the contract, persist updated world-state, and return player-facing options or narration paths in ActionResult metadata without treating chat text as the sole state store.

#### Scenario: Play step updates world-state file
- **WHEN** play_step executes a valid action
- **THEN** world-state on disk changes
- **AND** ActionResult includes the updated state path and step summary
