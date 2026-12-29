# Contributing to Midas

Midas lives in `apps/midas`. Setup, workflow, checks and releases work the same for every app and are described in the [main guide](../../CONTRIBUTING.md). This page covers what is special about Midas. Please never attach real bank statements, account numbers or other personal information to issues or pull requests.

## Running

Run these from the repository root:

```bash
npm run midas
npm run tauri -w apps/midas -- android dev
```

Bank sync over FinTS needs a product registration number from the [Deutsche Kreditwirtschaft](https://www.fints.org/de/hersteller/produktregistrierung). It is only used for the registered Midas builds and must not be committed. Set it as `MIDAS_FINTS_PRODUCT_ID` when building, the release workflow reads it from the secret of the same name in the `midas` environment. Without it Midas builds and runs as usual, only bank sync is turned off.

Each bank activates the registration on its own, often weeks after the others. To see where it is active yet, run this from `apps/midas/src-tauri` with `MIDAS_FINTS_PRODUCT_ID` set:

```bash
cargo run --example fints_probe
cargo run --example fints_probe -- 12030000
cargo run --example fints_probe -- --all
```

It opens an anonymous dialog without login and compares the answer with one for a made-up product ID. `registered` and `not registered` are reliable. `not checked` means the bank accepts any product in the anonymous dialog, so only a real login tells. `rejected` usually means the bank has no anonymous dialog, ING for example.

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

## Releases

Besides the keys every app has, the `midas` environment holds `MIDAS_FINTS_PRODUCT_ID` as a secret and `ANDROID_KEY_ALIAS=midas` as a variable.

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

The app needs only the internet permission and the one to install updates. Android's cloud backup skips Midas data, a direct transfer to a new phone includes it.

## License

By contributing, you agree that your contributions are licensed under the [AGPL-3.0](../../LICENSE).
