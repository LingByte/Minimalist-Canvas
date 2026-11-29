## ADDED Requirements

### Requirement: Storyboard create persists editable board and prompts
storyboard_create MUST persist a storyboard document and typed image-prompt assets. When Canvas image generation is available, generate_cover or board image actions MAY reuse existing workbench image channels without inventing a second credential store.

#### Scenario: Storyboard artifacts on disk
- **WHEN** storyboard_create succeeds
- **THEN** a storyboard file and at least one image-prompt asset file are persisted
- **AND** ActionResult lists them
