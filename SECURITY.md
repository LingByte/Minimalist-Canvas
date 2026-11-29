# Security

## Reporting a vulnerability

Email or open a private report with the maintainers for `LingByte/Minimalist-Canvas`. Do not file public issues for undisclosed vulnerabilities.

## Release signing

Desktop auto-update uses `tauri-plugin-updater` with a private signing key stored as the GitHub Actions secret `TAURI_SIGNING_PRIVATE_KEY`. The matching public key lives in `src-tauri/tauri.conf.json` → `plugins.updater.pubkey`.

Never commit the private updater key or `.tauri/updater.key` to the repository.
