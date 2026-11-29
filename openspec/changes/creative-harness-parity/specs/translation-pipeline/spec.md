## ADDED Requirements

### Requirement: Translation is resumable with glossary
translation_create MUST persist source binding, glossary, and translated segments so a interrupted run can resume without retranslating completed segments.

#### Scenario: Resume skips completed segments
- **WHEN** translation was partially completed and translation_create (or resume) runs again
- **THEN** completed segment artifacts are kept
- **AND** only remaining segments are processed
