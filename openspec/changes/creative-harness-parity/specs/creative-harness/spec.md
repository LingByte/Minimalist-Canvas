## ADDED Requirements

### Requirement: Typed capability actions are the only mutation path
The system SHALL expose creative production through a capability registry of named actions. Discussion and assistant prose MUST NOT be treated as proof that a work artifact was created or updated. A successful mutation MUST return an ActionResult that includes capability id, action id, work id (when applicable), artifact revision or checksums, and a list of persisted relative paths.

#### Scenario: Explicit write action returns ActionResult
- **WHEN** the user or agent invokes a registered recoverable-write action that completes successfully
- **THEN** the harness returns an ActionResult with ok=true, persisted paths, and a new artifact revision
- **AND** the assistant message alone is not used as completion proof

#### Scenario: Unknown action is rejected
- **WHEN** a caller requests an action id not registered for the active work profile
- **THEN** the harness fails closed without writing work files

### Requirement: Skills never grant write permission
Skills MAY inject professional methods into agent/worker prompts. Skills MUST NOT add filesystem write capabilities beyond what the harness action already authorizes.

#### Scenario: Activating a skill does not bypass confirmation
- **WHEN** an agent activates a creative skill via use_skill or profile auto-attach
- **THEN** subsequent mutations still go through harness actions
- **AND** no additional unrestricted write tool is granted solely by the skill

### Requirement: Atomic multi-file persistence
When an action updates multiple related files (manuscript + state + index), the harness MUST commit them as one atomic file set so a failure does not leave state advanced without manuscript (or the reverse).

#### Scenario: Partial failure leaves prior revision
- **WHEN** an atomic commit fails mid-write
- **THEN** the previous on-disk revision remains readable
- **AND** ActionResult reports failure

### Requirement: Episode observability
The harness SHALL append episode records for started/finished/failed actions (JSONL or equivalent under the project harness directory) including action id, work id, timestamps, and error summary when failed.

#### Scenario: Failed write is logged
- **WHEN** write_chapters fails after lock acquisition
- **THEN** an episode record with status failed is appended
- **AND** the book lock is released
