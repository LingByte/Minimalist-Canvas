## ADDED Requirements

### Requirement: Cover generation uses existing image channels
generate_cover MUST persist a cover prompt artifact and, when image generation succeeds, a cover image path under the work. Credentials MUST reuse Minimalist Canvas configured image channels (not a parallel InkOS-only secret store).

#### Scenario: Cover prompt persisted even if image fails
- **WHEN** cover prompt generation succeeds but image API fails
- **THEN** the prompt file is still persisted
- **AND** ActionResult reports partial success with an observation for the image failure
