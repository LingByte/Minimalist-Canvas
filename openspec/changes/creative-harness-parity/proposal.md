# Proposal

## Why

Minimalist Canvas novel/editor workspaces are still a blank ledger: `.minimalist` templates exist, but there is no production harness that enforces create → plan → write → settle → review → revise the way InkOS does across longform, short fiction, scripts, storyboards, interactive film, play worlds, adaptation, translation, and covers. Users asked for **full capability parity** (not a shell)—clean-room reimplementation of InkOS’s creative surface inside Canvas, without copying AGPL code.

## What Changes

- Introduce a **Creative Harness** runtime: typed capability actions, `ActionResult` + artifact revisions, discussion-vs-mutation boundary, atomic multi-file commits, episode/observability log
- Port **all InkOS production capabilities** as Canvas-owned runners (clean-room): longform, short-fiction, script, storyboard, interactive-film, interactive-world (Play), adaptation (fanfic/spinoff/imitation/continuation), translation, visual (cover)
- Ship matching **professional Skills** (SKILL.md methods only; no write permission) and bind them to work profiles
- Wire Editor/builtin Agent tools so Chat and explicit “Write Next” / production buttons share the same harness actions
- Ensure/migrate `.minimalist` ledgers; extend project kinds/workspaces as needed for non-novel works
- Supersede the thinner `novel-agent-pipeline` change: its ledger/pipeline goals fold into this program
- **No BREAKING** public APIs for canvas/video modes; novel Editor gains new tools and prompts

## Capabilities

### New Capabilities

- `creative-harness`: Shared runtime — profiles, capability registry, explicit + agent action paths, ActionResult/artifact revisions, atomic file sets, episode ledger, skill injection without write rights
- `longform-novel-pipeline`: Book foundation, write_chapters (plan→compose→draft→settle→audit→validate→persist), review, revise modes, resync, continuity ledger (volumes/characters/state/hooks/summaries)
- `short-fiction-pipeline`: Independent short story run (manuscript, outline, review notes, sales package)
- `script-pipeline`: Screenplay / short-drama / audio script create + revise against script specs
- `storyboard-pipeline`: Editable storyboard + image-prompt assets (ties into existing canvas/image tools where useful)
- `interactive-film-pipeline`: Story graph, flags, choices, draft_structure / connect_choice / remove_node
- `interactive-world-pipeline`: Play-world contract, world state, play_start / play_step, HUD-facing state files
- `adaptation-pipeline`: Fanfic / spinoff / imitation / continuation init with lineage + source canon
- `translation-pipeline`: Long-document translation with glossary and resumable artifacts
- `visual-cover-pipeline`: Cover prompt + image generation via existing workbench image channels

### Modified Capabilities

- (none yet under `openspec/specs/` — novel ledger was only planned under `novel-agent-pipeline`)

## Impact

- Code: new `src/features/canvas/lib/creative-harness/**`; builtin agent tools/context/harness; project scaffold / ensure; Editor production actions; bundled skills under `skills/` and `.minimalist/skills/`
- Data: workspace `works/` or kind-scoped trees under project root + `.minimalist` / `.canvas-harness` episode metadata (desktop Tauri FS)
- Platform: desktop primary; web preview read-limited — document FS gaps
- i18n: zh-CN + en-US for production action labels/errors
- CHANGELOG Unreleased required when user-visible harness ships; VERSION only on release
- License: **clean-room** — architecture/contracts from InkOS + AI-Novel references; **no verbatim copy** of AGPL sources under `example/inkos-master`
- Out of scope this change’s first archive: cloning InkOS Studio UI pixel-for-pixel, OpenClaw/ClawHub packaging, overnight daemon scheduler, GPTZero commercial detectors (optional later)
