# Agent guide — Minimalist Canvas

Local-first Tauri 2 + React 19 desktop studio. Package manager is **Bun** (see `.bun-version`). Rust lives in `src-tauri/` and `crates/tomato-library/`.

## Dev notes (macOS)

`bun run tauri:dev` may print `error messaging the mach port for IMKCFRunLoopWakeUpReliable`.
That is **benign system IMK noise** (WebKit text focus / input method), not an app crash.
`scripts/tauri-dev.mjs` filters that line from stderr; do not chase it as a product bug.

## Hard rule: local CI before every commit

Do **not** create a git commit (or push) until the same checks GitHub Actions runs have passed locally on the current tree. If anything fails, fix it first; never skip, `--no-verify`, or push knowing CI will fail.

### Frontend job (`check` in `.github/workflows/ci.yml`)

```bash
bun install --frozen-lockfile   # if deps changed
bun run typecheck
bun run lint
bun run test
bun run test:coverage
bun run test:scripts
bun run skills:sync:check
bun run build
test -f dist/index.html
```

Shortcut that covers most of the above: `bun run ci`  
(`ci` = typecheck + lint + test + scripts + coverage + build + rust tests + skills check)

### Rust job (`rust` in CI) — required when touching Rust **or** before any commit that will hit `main` / Release

```bash
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo fmt --manifest-path crates/tomato-library/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo clippy --manifest-path crates/tomato-library/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path crates/tomato-library/Cargo.toml
```

On Linux CI images, Tauri needs GTK/WebKit **and** explicit `libglib2.0-dev` / `libsoup-3.0-dev` (see workflow). macOS agents can run fmt/clippy/test without those apt packages.

### Deny job

When changing `Cargo.toml` / `Cargo.lock` / `deny.toml`:

```bash
cargo deny --manifest-path src-tauri/Cargo.toml --config deny.toml check
```

### Scope rule of thumb

| Change set | Minimum local gate |
| --- | --- |
| TS/TSX/i18n/tests/scripts/skills only | Frontend job (or `bun run ci` without needing Linux GTK) |
| `src-tauri/**` or `crates/**` | Frontend + Rust jobs |
| Dependencies / licenses | Frontend + Rust + `cargo deny` |
| Release / tag | Full frontend + Rust (+ deny if lockfile moved) |

## Product conventions agents must respect

- **Changelog** (`src/features/canvas/CHANGELOG.md`): only user-facing product changes. No CI, packaging, license-allowlist, Dependabot, or “aligned crate versions” noise.
- **Commits**: only when the user asks; prefer small thematic batches; do not amend unless explicitly requested and safe.
- **Updater / branding**: keep `@tauri-apps/*` major.minor aligned with locked Rust crates; show real updater error text to users.
- **i18n**: keep `zh-CN` / `en-US` leaf keys in parity for edited namespaces.

## Layout map

- App UI: `src/features/canvas/`
- Host shell / constants: `src/`
- Desktop: `src-tauri/`
- Tomato novel library crate: `crates/tomato-library/`
- Regressions: `tests/regressions/`
- CI: `.github/workflows/ci.yml`, Release: `.github/workflows/release.yml`
