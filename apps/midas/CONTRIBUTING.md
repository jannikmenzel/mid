# Contributing to Midas

Thanks for your interest in improving Midas! Bug reports, ideas and pull requests are welcome.

## Before you start

- For larger changes, please open an issue first so we can agree on the approach.
- Never attach real bank statements, account numbers or other personal information to issues or pull requests.

## Setup

Requirements: Node 20+ and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system. Midas lives in the Mid repository under `apps/midas`. Run the commands below from the repository root. The Rust version is pinned in `rust-toolchain.toml` and installed automatically by `rustup`. Android needs Android Studio with the NDK, and `ANDROID_HOME`, `NDK_HOME` and `JAVA_HOME` set.

```bash
npm install
npm run midas
npm run tauri -w apps/midas -- android dev
```

Bank sync over FinTS needs a product registration number from the [Deutsche Kreditwirtschaft](https://www.fints.org/de/hersteller/produktregistrierung). It is only used for the registered Midas builds and must not be committed. Set it as `MIDAS_FINTS_PRODUCT_ID` when building, the release workflow reads it from the secret of the same name in the `midas` environment. Without it Midas builds and runs as usual, only bank sync is turned off.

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
scripts/third_party_notices.sh THIRD_PARTY_NOTICES.txt apps/midas
```

## Code layout

Paths below are relative to `apps/midas`.

- The database schema lives in `src-tauri/migrations/`. Every schema change goes into a new file named after the version that ships it and is registered in `ALL` in `src-tauri/src/migrations.rs`.
- Backend commands are registered in `src-tauri/src/commands.rs`. Each entry there becomes both a Tauri command and an MCP tool.
- `scripts/demo-data.mjs` fills a data folder with fictional data for screenshots.
- The merchant list, keywords and column words for imports are CSV files in `src-tauri/data/`, see its README. `cargo test` checks them.
- Names, categories and their source are derived from the raw bank data by `decide` in `src-tauri/src/rules.rs`. When that logic changes, raise `PIPELINE_VERSION` there, so existing databases are recomputed once on the next start.

To run the MCP server from source against a separate data folder:

```bash
cargo build --release --bin midas-mcp
claude mcp add midas -e MIDAS_DATA_DIR=/path/to/demo -- "$PWD/target/release/midas-mcp"
```

In development, `MID_FAKE_UPDATE=0.2.0 npm run midas` offers a fake version at startup and on **Check now** instead of asking for updates.

## Releases

Pushing a tag `midas-v<version>` builds macOS, Windows, Linux and Android in GitHub Actions (`.github/workflows/release.yml` in the repository root) and creates a draft release. Once the draft is published, `.github/workflows/updates.yml` puts its `latest.json` on `https://mid.jannikmenzel.me/midas/latest.json`, where installed apps look for updates. The workflow reads these from the `midas` environment:

| Name | Kind | Content |
| --- | --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | Secret | Private key that signs the desktop updates, created with `npm run tauri signer generate` |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Secret | Its password |
| `ANDROID_KEYSTORE_BASE64` | Secret | The Android keystore, base64 encoded |
| `ANDROID_KEY_PASSWORD` | Secret | Password of the keystore and its key |
| `MIDAS_FINTS_PRODUCT_ID` | Secret | FinTS product registration number |
| `ANDROID_KEY_ALIAS` | Variable | `midas` |

The public updater key is in `plugins.updater` in `src-tauri/tauri.conf.json`. Both keys must stay the same for the lifetime of the app, otherwise installed apps can no longer update.

To build the Android APK locally:

```bash
npm run tauri -w apps/midas -- android build --apk --target aarch64
```

The APK lands in `src-tauri/gen/android/app/build/outputs/apk/universal/release/`. Leave out `--target aarch64` to include all architectures. Without a key the APK is unsigned and Android refuses it. To sign it, create `src-tauri/gen/android/keystore.properties`, which Git ignores:

```properties
storeFile=/Users/you/midas-release.jks
keyAlias=midas
password=your-keystore-password
```

The app needs only the internet permission. Android's cloud backup skips Midas data, a direct transfer to a new phone includes it.

## License

By contributing, you agree that your contributions are licensed under the [AGPL-3.0](../../LICENSE).
