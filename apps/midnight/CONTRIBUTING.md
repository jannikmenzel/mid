# Contributing to Midnight

Thanks for your interest in improving Midnight! Bug reports, ideas and pull requests are welcome.

## Before you start

- For larger changes, please open an issue first so we can agree on the approach.
- Never attach real invoices, receipts, tax data or other personal information to issues or pull requests.

## Setup

Requirements: Node 20+ and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system. Midnight lives in the Mid repository under `apps/midnight`. Run the commands below from the repository root. The Rust version is pinned in `rust-toolchain.toml` and installed automatically by `rustup`. LaTeX (`xelatex` from MacTeX, MiKTeX or TeX Live) is required to create invoice and timesheet PDFs.

```bash
npm install
npm run midnight
```

`npm install` also sets up the Git hooks. Before each commit they run the checks below.

## Checks

Please make sure these pass before opening a pull request. CI runs the same checks.

```bash
npm run typecheck
npm test
cargo fmt --all --check
cargo clippy --all-targets -- -D warnings
cargo test
```

The third-party license notices bundled with the app are generated during the release build. To inspect them locally, install [cargo-about](https://github.com/EmbarkStudios/cargo-about) and run:

```bash
cargo install cargo-about --locked --features cli
scripts/third_party_notices.sh THIRD_PARTY_NOTICES.txt apps/midnight
```

## Code layout

Paths below are relative to `apps/midnight`.

- The database schema lives in `src-tauri/migrations/`. Every schema change goes into a new file named after the version that ships it and is registered in `ALL` in `src-tauri/src/migrations.rs`.
- Backend commands are registered in `src-tauri/src/commands.rs`. Each entry there becomes both a Tauri command and an MCP tool.
- `scripts/demo-data.mjs` fills a data folder with fictional data for screenshots.

To run the MCP server from source against a separate data folder:

```bash
cargo build --release --bin midnight-mcp
claude mcp add midnight -e MIDNIGHT_DATA_DIR=/path/to/demo -- "$PWD/target/release/midnight-mcp"
```

In development, `MID_FAKE_UPDATE=0.2.0 npm run midnight` offers a fake version at startup and on **Check now** instead of asking for updates.

## Releases

Pushing a tag `midnight-v<version>` builds macOS, Windows and Linux in GitHub Actions (`.github/workflows/release.yml` in the repository root) and creates a draft release. Once the draft is published, `.github/workflows/updates.yml` puts its `latest.json` on `https://mid.jannikmenzel.me/midnight/latest.json`, where installed apps look for updates. The workflow reads these secrets from the `midnight` environment:

| Secret | Content |
| --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | Private key that signs the updates, created with `npm run tauri signer generate` |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Its password, if the key has one |

The public updater key is in `plugins.updater` in `src-tauri/tauri.conf.json`. It must stay the same for the lifetime of the app, otherwise installed apps can no longer update.

## License

By contributing, you agree that your contributions are licensed under the [AGPL-3.0](../../LICENSE).
