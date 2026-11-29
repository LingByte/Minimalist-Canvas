## ADDED Requirements

### Requirement: Interactive film graph mutations are harness actions
interactive_film_create, draft_structure, connect_choice, and remove_node MUST persist a story graph and flags on disk. Graph edits MUST go through harness actions so Chat prose cannot silently rewrite the graph without ActionResult.

#### Scenario: Connect choice updates graph file
- **WHEN** connect_choice links two nodes
- **THEN** the story-graph file on disk reflects the edge
- **AND** ActionResult reports the new artifact revision
