# Contributing to Mid

Mid is the shared base of the Mid apps. A change here reaches every app with its next build, so keep changes small and say in `CHANGELOG.md` what apps need to do.

## Before you start

- For larger changes, please open an issue first so we can agree on the approach.
- Never attach real data or other personal information to issues or pull requests. Test data is made up.
- Code that only one app needs stays in that app. The kit takes it once a second app needs it.

## Setup

Requirements: Node 20+ and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system. The Rust version is pinned in `rust-toolchain.toml` and installed automatically by `rustup`. Android needs Android Studio with the NDK, and `ANDROID_HOME`, `NDK_HOME` and `JAVA_HOME` set.

```bash
npm install
npm run tauri dev
npm run tauri android dev
```

`npm install` also sets up the Git hooks. Before each commit they run the checks below.

Passwords and PINs live in one keychain entry per app. On macOS, debug builds reach it through `/usr/bin/security`, because the keychain ties access to the hash of each build. macOS asks once, and "Always Allow" keeps working across rebuilds.

## Checks

Please make sure these pass before opening a pull request. CI runs the same checks, plus an Android build.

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
npm run notices
```

## Code layout

- `crates/mid-core` is the Rust base. Each app passes its `Config` once through `mid_core::init`, the kit reads name, migrations, sync kind, MCP tools and updater URLs from it.
- `packages/mid-ui` is the React kit: tokens, styles, components and the Vite plugin `midUi()` that serves the splash, fonts and theme script.
- `app/` is the template. Its notes module shows a migration, a Rust module, `commands!` entries, an API wrapper and a page. Keep it working, it is what new apps start from.
- Kit strings are in `packages/mid-ui/src/lib/i18n.de.ts`. Apps add their own with `registerMessages`.

To run the template's MCP server against a separate data folder:

```bash
cargo build --release --bin mid-app-mcp
claude mcp add mid-app -e MID_APP_DATA_DIR=/path/to/data -- "$PWD/target/release/mid-app-mcp"
```

In development, `MID_FAKE_UPDATE=0.2.0 npm run tauri dev` offers a fake version at startup and on **Check now** instead of asking GitHub.

## Releases

`mid` itself is versioned with tags, and apps can pin one. The release workflow builds the template app for macOS, Windows, Linux and Android when a `v*` tag is pushed and creates a draft release. Apps created with `scripts/new-app.mjs` get the same workflow. It needs these repository secrets:

| Secret | Content |
| --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | Private key that signs the desktop updates, created with `npm run tauri signer generate` |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Its password |
| `ANDROID_KEYSTORE_BASE64` | The Android keystore, base64 encoded |
| `ANDROID_KEY_PASSWORD` | Password of the keystore and its key `release` |

The public updater key goes into `plugins.updater.pubkey` in `tauri.conf.json`. The template ships a placeholder there. Both keys must stay the same for the lifetime of an app, otherwise installed apps can no longer update.

## License

By contributing, you agree that your contributions are licensed under the [AGPL-3.0](LICENSE).
