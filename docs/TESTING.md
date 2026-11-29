# Testing

Testing layout mirrors the CinyuVerse stack (without Playwright e2e), adapted for Bun + Rsbuild + Tauri.

| Layer | Tool | Command | Location |
| --- | --- | --- | --- |
| Unit | Vitest + Testing Library | `bun run test:unit` | `src/**/*.test.ts(x)` |
| Integration | Vitest | `bun run test:integration` | `tests/integration/` |
| Business regressions | Vitest | `bun run test:regression` | `tests/` + `tests/regressions/` |
| All frontend Vitest | Vitest | `bun run test` | all projects above |
| Coverage | Vitest v8 | `bun run test:coverage` | `coverage/` (gated in CI + release) |
| Script / release contracts | `node --test` | `bun run test:scripts` | `scripts/*.test.mjs` |
| Bundled skills integrity | Bun script | `bun run skills:sync:check` | `skills/bundled/` |
| Rust / Tauri | Cargo | `bun run test:rust` | `src-tauri`, `crates/tomato-library` |
| Local gate | — | `bun run check` | typecheck + lint + vitest + scripts |
| Full CI local | — | `bun run ci` | check + coverage + build + Rust + skills check |
| Frontend production build | Rsbuild | `bun run build` | `dist/` |

Toolchain pin: [`.bun-version`](../.bun-version) (CI / release both read this).

## Conventions

- **Unit**: pure helpers and store helpers next to source.
- **Integration**: multi-module flows under `tests/integration/`.
- **Business regressions**: product invariants under `tests/regressions/` — branding, release/CI wiring, onboarding, prompt library, watermark, sidebar/nav ↔ router, storage keys + migration, landing, canvas import/folder, media `/health`, MCP/media bridges, Tauri commands, updater, external skill packs, i18n parity, MIME/drop contracts, logo + capabilities + icons. Prefer source-contract checks.
- Mock Tauri + persist backends in `src/test/vitest.setup.ts`.
- Bump versions with `node scripts/bump-version.mjs <version>` (`--dry-run` supported) so package / Tauri / Cargo / `VERSION` stay aligned.

## CI (`.github/workflows/ci.yml`)

On `main` PRs/pushes (concurrency cancel-in-progress):

1. **check** — frozen Bun install → typecheck → lint → Vitest → coverage → script contracts → `skills:sync:check` → `bun run build` + `dist/index.html`
2. **rust** — `cargo fmt --check` → `cargo clippy -D warnings` → `cargo test` (Tauri + tomato-library)
3. **deny** — `cargo-deny` advisory/license scan (`continue-on-error` while the allowlist settles)

## Release (`.github/workflows/release.yml`)

Tag `v*` or workflow_dispatch:

1. **preflight** — check + coverage + skills check + build + Rust fmt/clippy/test
2. **create-release** — version from `tauri.conf.json`; tag push must equal `v${version}`
3. **publish** — macOS / Windows Tauri matrix with shared `releaseId`
4. **verify** — stable assets reachable on latest release

See [RELEASE.md](./RELEASE.md) and [SECURITY.md](../SECURITY.md).
