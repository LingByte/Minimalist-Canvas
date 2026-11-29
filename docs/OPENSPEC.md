# OpenSpec

[OpenSpec](https://openspec.dev/) is the repo’s **spec-driven** workflow for larger changes: agree on proposal / specs / design / tasks in Markdown, then implement against that plan.

## Layout

| Path | Purpose |
| --- | --- |
| `openspec/config.yaml` | Project context + artifact/operation rules for agents |
| `openspec/specs/` | Durable capability specs |
| `openspec/changes/` | In-flight change folders |
| `openspec/changes/archive/` | Completed changes |
| `.agents/skills/openspec-*` | Cursor skills (project-scoped) |

## CLI

Install once (machine):

```bash
npm install -g @fission-ai/openspec@latest --registry=https://registry.npmjs.org
```

Refresh skills after CLI upgrades:

```bash
openspec update
```

## In Cursor

Restart Cursor (or reload the window) so skills pick up. Then use:

| Skill | When |
| --- | --- |
| `/openspec-explore` | Think through a problem before proposing |
| `/openspec-propose` | Draft `openspec/changes/<name>/` (proposal, specs, design, tasks) |
| `/openspec-apply-change` | Implement tasks from an active change |
| `/openspec-update-change` | Revise the plan mid-flight |
| `/openspec-sync-specs` | Fold change specs into `openspec/specs/` |
| `/openspec-archive-change` | Archive a finished change |

Example:

```text
/openspec-propose speed up prompt center cold start
```

Small bugfixes and one-file tweaks do not need OpenSpec — use it for multi-surface features, architectural shifts, or release-sensitive work.
