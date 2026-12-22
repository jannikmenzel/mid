# Contributing to Midori

Midori lives in `apps/midori`. Setup, workflow, checks and releases work the same for every app and are described in the [main guide](../../CONTRIBUTING.md). This page covers what is special about Midori. Please never attach real health data or other personal information to issues or pull requests.

## Running

Run these from the repository root:

```bash
npm run midori
npm run tauri -w apps/midori -- android dev
```

## Code layout

Paths below are relative to `apps/midori`.

- The database schema lives in `src-tauri/migrations/`. Every schema change goes into a new file named after the version that ships it and is registered in `ALL` in `src-tauri/src/migrations.rs`.
- Backend commands are registered in `src-tauri/src/commands.rs`. Each entry there becomes both a Tauri command and an MCP tool.
- Midori syncs row by row (`SyncKind::Records`). The rules for new tables and columns are in [docs/architecture.md](../../docs/architecture.md#sync-kinds).
- Foods, nutrients and search words are CSV files in `src-tauri/data/`, see its [README](src-tauri/data/README.md). `cargo test` checks them.
- Diary entries and recipes keep a copy of the nutrients, so later changes to a food do not alter past days.
- Health Connect is read in `src-tauri/gen/android/app/src/main/java/app/midori/` and stored by `src-tauri/src/health.rs`.

## Demo data

`scripts/demo-data.mjs` writes a database with 120 days of fictional data that end today, or on the day given as second argument. It replaces the file at that path, so use a separate folder:

```bash
node apps/midori/scripts/demo-data.mjs /path/to/demo/midori.db
MIDORI_DATA_DIR=/path/to/demo npm run midori
```

To run the MCP server from source against the same folder:

```bash
cargo build --release --bin midori-mcp
claude mcp add midori -e MIDORI_DATA_DIR=/path/to/demo -- "$PWD/target/release/midori-mcp"
```

## Releases

To build the Android APK locally:

```bash
npm run tauri -w apps/midori -- android build --apk --target aarch64
```

The APK lands in `src-tauri/gen/android/app/build/outputs/apk/universal/release/`. Without a key it is unsigned and Android refuses it. Signing works as described for [Midas](../midas/CONTRIBUTING.md#releases).

The app needs the internet permission and, once the user allows it, read access to steps, active calories, workouts and sleep in Health Connect. Android's cloud backup and the direct transfer to a new phone both skip Midori data, use the sync instead.

## License

By contributing, you agree that your contributions are licensed under the [AGPL-3.0](../../LICENSE).
