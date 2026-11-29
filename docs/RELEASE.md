# Desktop release (macOS + Windows)

CI workflow: [`.github/workflows/release.yml`](../.github/workflows/release.yml)

Publishes:

| Asset | Used by |
| --- | --- |
| `Minimalist-Canvas-macOS.dmg` | Website `/download` + GitHub latest |
| `Minimalist-Canvas-Windows-x64.exe` | Website `/download` + GitHub latest |
| `latest.json` + `.sig` | In-app auto-update |

Website download page (`simplefuture.zone/download`) already resolves
`https://github.com/LingByte/Minimalist-Canvas/releases/latest/...` — no web URL change needed when asset names stay the same.

## Prerequisites (one-time)

1. GitHub Actions secret `TAURI_SIGNING_PRIVATE_KEY` = contents of `.tauri/updater.key`
2. Optional: `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if the key was password-protected
3. Public key in `src-tauri/tauri.conf.json` → `plugins.updater.pubkey` must match that private key

See [AUTO_UPDATE.md](./AUTO_UPDATE.md).

## Ship a version

1. Bump every version field together (keep them identical):

```bash
node scripts/bump-version.mjs 0.1.17
```

This updates `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, and `src/features/canvas/VERSION` (sidebar / footer UI version). Preview with `--dry-run` first if needed.
2. Run `bun run ci` locally (includes coverage, build, Rust tests, and `skills:sync:check`). Release **preflight** re-runs the same class of gates.
3. Commit and push to `main`.
4. Tag **exactly** `v` + the bumped version, then push:

```bash
git tag v0.1.17
git push origin v0.1.17
```

A mismatched tag (e.g. `v0.1.17` while `tauri.conf.json` is still `0.1.16`) fails in `create-release`.
5. Or run **Actions → Release → Run workflow** (`workflow_dispatch`) after the bump is on the default branch.
6. Confirm the GitHub Release has:
   - `Minimalist-Canvas-macOS.dmg`
   - `Minimalist-Canvas-Windows-x64.exe`
   - `latest.json`
   - updater `.sig` / archive assets

After that, `/download` and in-app updater both pick up the new build automatically.
